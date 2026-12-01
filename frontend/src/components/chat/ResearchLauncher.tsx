"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "@/components/icons";
import A4ResearchReport from "@/components/chat/A4ResearchReport";
import {
  fetchResearchStatus,
  getGroqKey,
  getResearchModel,
  researchModelLabel,
  runResearchReport,
  type ResearchAttachmentInput,
  type ResearchMeta,
  type ResearchReport,
  type ResearchStatus,
} from "@/lib/api";

/**
 * ResearchLauncher — THE GROQ RESEARCH DOOR (2026-12, header island like
 * SettingsGear): one button opens the sheet where a teacher asks a research
 * question, attaches .txt/.pdf/.docx source files, and gets back an A4
 * report — real sources from browser_search, probability numbers that came
 * out of real Python runs (code_interpreter), printed from a deterministic
 * template (the model never writes HTML — Trap 2).
 *
 * THE HONEST WAIT (Trap 3 / the +12s law): a single research call is
 * multi-tool work — the sheet says so, ticks real elapsed seconds, offers
 * cancel, and on a policy-limited 429 shows the provider's retry_after_s
 * countdown instead of a fake spinner. Key errors point at Settings (the
 * BYOK gsk_ key rides X-Groq-Key) or the deployment env.
 */

const MAX_ATTACHMENTS = 3;
const MAX_FILE_BYTES = 2_500_000; // mirrors the backend attachment cap
const ACCEPTED = ".txt,.docx,.pdf";

type Phase = "idle" | "running" | "done";

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("could not read the file"));
    reader.readAsDataURL(file);
  });
}

export default function ResearchLauncher() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ResearchStatus | null>(null);
  const [question, setQuestion] = useState("");
  const [attachments, setAttachments] = useState<ResearchAttachmentInput[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<{ msg: string; retryAfterS?: number; kind?: string } | null>(null);
  const [result, setResult] = useState<{ report: ResearchReport; meta?: ResearchMeta } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Engine truth on open (which model really runs, env key present?)
  useEffect(() => {
    if (!open || status) return;
    fetchResearchStatus().then(setStatus);
  }, [open, status]);

  // THE ELAPSED TICKER — real seconds, no fake progress (the reset lives
  // in run()'s event handler; the effect only owns the interval)
  useEffect(() => {
    if (phase !== "running") return;
    const t0 = Date.now();
    const iv = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => window.clearInterval(iv);
  }, [phase]);

  // Escape closes (except mid-run — a research call cannot re-enter cheaply)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && phase !== "running") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, phase]);

  const reset = useCallback(() => {
    setQuestion("");
    setAttachments([]);
    setPhase("idle");
    setError(null);
    setResult(null);
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const close = useCallback(() => {
    if (phase === "running") abortRef.current?.abort();
    setOpen(false);
    reset();
  }, [phase, reset]);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const next = [...attachments];
    for (const f of Array.from(files)) {
      if (next.length >= MAX_ATTACHMENTS) break;
      if (f.size > MAX_FILE_BYTES) {
        setError({ msg: `${f.name} is over the 2.5MB attachment cap` });
        continue;
      }
      try {
        next.push({ name: f.name, data_url: await readFileAsDataUrl(f) });
      } catch {
        setError({ msg: `${f.name} could not be read` });
      }
    }
    setAttachments(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const run = async () => {
    const q = question.trim();
    if (q.length < 5 || phase === "running") return;
    setError(null);
    setResult(null);
    setElapsed(0);
    setPhase("running");
    const ac = new AbortController();
    abortRef.current = ac;
    // THE TEACHER'S ENGINE PICK (the dropdown law): the GPT-OSS brain from
    // THE BRAINS panel rides this call; an unknown stored id resolves to
    // "auto" server-side, so the body only carries deliberate picks.
    const pick = getResearchModel();
    const res = await runResearchReport(q, attachments, ac.signal, pick);
    if (res.ok && res.report) {
      setResult({ report: res.report, meta: res.meta });
      setPhase("done");
    } else if (res.kind === "cancelled") {
      setPhase("idle");
    } else {
      setPhase("idle");
      setError({
        msg: friendlyError(res.error || "the research call failed", res.kind),
        retryAfterS: res.retry_after_s,
        kind: res.kind,
      });
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="w-9 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 flex items-center justify-center transition shrink-0"
        title="Research report — web-verified sources + Python-checked probability math (Groq)"
        aria-label="Research report kholein — Groq research engine"
      >
        <Search className="w-[17px] h-[17px]" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && phase !== "running") close();
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Research report"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-zinc-200 bg-white shadow-2xl sm:rounded-2xl">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-zinc-900">
                    Research Report
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">
                    {getResearchModel() === "auto" && status
                      ? `${status.model} (auto ladder) · ${status.tools.join(" + ")}`
                      : `${researchModelLabel(getResearchModel())} · web sources + Python probability math`}
                  </div>
                </div>
              </div>
              <button
                onClick={close}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100"
                aria-label="Band karein"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              {phase === "done" && result ? (
                <A4ResearchReport
                  report={result.report}
                  meta={result.meta}
                  onBack={reset}
                />
              ) : phase === "running" ? (
                /* THE HONEST WAIT */
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <Loader2 className="h-8 w-8 animate-spin text-zinc-700" />
                  <div className="text-[14px] font-semibold text-zinc-900">
                    Research chal rahi hai — {elapsed}s
                  </div>
                  <p className="max-w-sm text-[12px] leading-relaxed text-zinc-500">
                    browser_search sources jama kar raha hai aur code_interpreter
                    probability math Python me chala raha hai. Ye multi-tool
                    kaam hai — usually 30&ndash;90s, kabhi us se bhi zyada.
                    Report aane par A4 sheet ban jayegi.
                  </p>
                  <button
                    onClick={() => abortRef.current?.abort()}
                    className="mt-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                /* THE FORM */
                <div className="space-y-4">
                  {!getGroqKey() && !(status?.env_key_configured) && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12px] leading-relaxed text-amber-900">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <span>
                        Groq key set nahi hai. Settings &rarr; AI Key me apni{" "}
                        <span className="font-mono">gsk_…</span> key lagayein
                        (research usi se chalegi), ya deployment par{" "}
                        <span className="font-mono">GROQ_API_KEY</span> env
                        rakhein.
                      </span>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="qbr-research-question"
                      className="mb-1.5 block text-[12px] font-semibold text-zinc-700"
                    >
                      Research question
                    </label>
                    <textarea
                      id="qbr-research-question"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      rows={3}
                      maxLength={2000}
                      placeholder="e.g. Class 9 BSEK 2026 ke liye Islamiat paper ke marks distribution ki probability analysis karein"
                      className="w-full resize-y rounded-xl border border-zinc-300 bg-white px-3 py-2 text-[13px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                    />
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-zinc-700">
                        Source files{" "}
                        <span className="font-normal text-zinc-400">
                          (.txt / .pdf / .docx, max {MAX_ATTACHMENTS})
                        </span>
                      </span>
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={attachments.length >= MAX_ATTACHMENTS}
                        className="flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-100 transition disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Attach
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept={ACCEPTED}
                        multiple
                        className="hidden"
                        onChange={(e) => void addFiles(e.target.files)}
                      />
                    </div>
                    {attachments.length > 0 ? (
                      <ul className="space-y-1.5">
                        {attachments.map((a, i) => (
                          <li
                            key={i}
                            className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5"
                          >
                            <span className="flex min-w-0 items-center gap-2 text-[12px] text-zinc-700">
                              <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                              <span className="truncate">{a.name}</span>
                            </span>
                            <button
                              onClick={() =>
                                setAttachments(attachments.filter((_, j) => j !== i))
                              }
                              className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700"
                              aria-label={`${a.name} hatayein`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-zinc-400">
                        Optional — attached text rides the report as primary
                        source material (2.5MB cap, first ~12,000 chars).
                      </p>
                    )}
                  </div>

                  {error && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[12px] leading-relaxed text-red-800">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                        <div className="min-w-0">
                          <p>{error.msg}</p>
                          {typeof error.retryAfterS === "number" && error.retryAfterS > 0 && (
                            <RetryCountdown
                              seconds={error.retryAfterS}
                              onFire={() => {
                                setError(null);
                                void run();
                              }}
                            />
                          )}
                          {error.kind === "auth" && (
                            <p className="mt-1 text-red-700">
                              Settings &rarr; AI Key se key check karein ya naya
                              key console.groq.com se lein.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            {phase !== "done" && (
              <div className="flex items-center justify-between gap-3 border-t border-zinc-200 bg-zinc-50 px-4 py-3">
                <span className="text-[11px] text-zinc-500">
                  {status?.env_key_configured || getGroqKey()
                    ? "Engine ready"
                    : "Key chahiye — Settings me lagayein"}
                </span>
                <button
                  onClick={() => void run()}
                  disabled={phase === "running" || question.trim().length < 5}
                  className="rounded-xl bg-zinc-900 px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Run research
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function friendlyError(raw: string, kind?: string): string {
  if (kind === "rate_limited")
    return `Groq rate limit — ${raw}`;
  if (kind === "auth")
    return "Groq key ka masla hai — key reject hui ya set nahi hai.";
  if (kind === "parse")
    return "Report JSON theek nahi bana (do koshish ke baad bhi) — dobara koshish karein.";
  if (kind === "transport" || kind === "network")
    return "Groq tak network nahi pohancha — connection check karke dobara koshish karein.";
  return raw;
}

/** THE COUNTDOWN BUTTON (the +12s law, Groq flavor): the server named a
 *  wait — the button ticks it down honestly and only then re-fires (the
 *  HUMAN's tap armed it; the timer just gates the re-try). */
function RetryCountdown({ seconds, onFire }: { seconds: number; onFire: () => void }) {
  const [left, setLeft] = useState(Math.ceil(seconds));
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left]);
  return (
    <button
      onClick={left <= 0 ? onFire : undefined}
      disabled={left > 0}
      className="mt-2 flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-2.5 py-1.5 text-[12px] font-medium text-red-800 hover:bg-red-100 disabled:opacity-70"
    >
      <RotateCcw className="h-3.5 w-3.5" />
      {left > 0 ? `${left}s baad dobara chalayein` : "Dobara chalayein"}
    </button>
  );
}
