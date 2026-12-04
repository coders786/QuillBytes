"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, MicOff, Square, X } from "@/components/icons";
import QuillPen from "./QuillPen";
import {
  QuillLiveEngine,
  type LiveDocumentLanded,
  type LiveLine,
  type LivePhase,
} from "@/lib/live";

export interface QuillLiveProps {
  /** Places voice notes in composer if user wants a draft. */
  onHandoff?: (text: string) => void;
  /** Opens Settings when key/mic needs attention. */
  onOpenSettings?: () => void;
  /** Active chat session id (auto-created on demand when null). */
  sessionId?: string | null;
  /** Fired when a paper/document lands or is updated mid-call. */
  onDocument?: (doc: LiveDocumentLanded) => void;
  /** Fired whenever a voice tool creates or mutates session state. */
  onSessionRefresh?: (sessionId: string) => void;
  /** Real-time compact status string for chat/player progress updates. */
  onStatusUpdate?: (msg: string | null) => void;
  /** Quick preview/export callbacks (optional). */
  onOpenPreview?: () => void;
  onSavePdf?: () => void;
  onPrintDoc?: () => void;
  /** Execute UI navigation / composer actions triggered by voice. */
  onAppTool?: (
    call: { id: string; name: string; args: Record<string, unknown> }
  ) => Promise<{ ok: boolean; summary: string }>;
}

const APP_TOOL_LABELS: Record<string, string> = {
  open_view: "Opening view…",
  set_composer_draft: "Updating draft…",
  send_chat_message: "Sending message…",
  show_note: "Updating…",
};

const WAVE_BAR_COUNT = 16;

function pulseHaptic(pattern: number | number[]) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    /* ignore unsupported haptic */
  }
}

export default function QuillLive({
  onHandoff,
  onOpenSettings,
  sessionId,
  onDocument,
  onSessionRefresh,
  onStatusUpdate,
  onOpenPreview,
  onSavePdf,
  onPrintDoc,
  onAppTool,
}: QuillLiveProps) {
  const [liveId, setLiveId] = useState(0);

  const startLive = useCallback(() => {
    pulseHaptic(14);
    setLiveId((c) => c + 1);
  }, []);

  // Idle state: ONLY a clean circular pen icon button floating neatly above the prompt bar.
  if (!liveId) {
    return (
      <div className="flex justify-center sm:justify-end w-full pointer-events-none">
        <button
          type="button"
          onClick={startLive}
          className="pointer-events-auto relative w-11 h-11 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white inline-flex items-center justify-center shadow-[0_8px_22px_-4px_rgba(24,24,27,0.38)] hover:shadow-[0_12px_28px_-4px_rgba(24,24,27,0.48)] active:scale-95 transition border border-zinc-700/80 cursor-pointer"
          title="Start voice assistant"
          aria-label="Start voice assistant"
        >
          <QuillPen className="w-7 h-7" />
        </button>
      </div>
    );
  }

  return (
    <FloatingVoicePen
      key={liveId}
      sessionId={sessionId}
      onHandoff={onHandoff}
      onOpenSettings={onOpenSettings}
      onDocument={onDocument}
      onSessionRefresh={onSessionRefresh}
      onStatusUpdate={onStatusUpdate}
      onOpenPreview={onOpenPreview}
      onSavePdf={onSavePdf}
      onPrintDoc={onPrintDoc}
      onAppTool={onAppTool}
      onClose={() => {
        onStatusUpdate?.(null);
        setLiveId(0);
      }}
      onRetry={() => setLiveId((c) => c + 1)}
    />
  );
}

function FloatingVoicePen({
  sessionId,
  onHandoff: _onHandoff,
  onOpenSettings: _onOpenSettings,
  onDocument,
  onSessionRefresh,
  onStatusUpdate,
  onOpenPreview: _onOpenPreview,
  onSavePdf: _onSavePdf,
  onPrintDoc: _onPrintDoc,
  onAppTool,
  onClose,
  onRetry,
}: QuillLiveProps & { onClose: () => void; onRetry: () => void }) {
  const [phase, setPhase] = useState<LivePhase>("checking");
  const [status, setStatus] = useState("Connecting…");
  const [lines, setLines] = useState<LiveLine[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ msg: string; code: string } | null>(null);
  const [appTool, setAppTool] = useState("");
  const [thinkingLive, setThinkingLive] = useState(false);

  const engineRef = useRef<QuillLiveEngine | null>(null);
  const orbRef = useRef<HTMLButtonElement | null>(null);
  const ringInnerRef = useRef<HTMLDivElement | null>(null);
  const ringOuterRef = useRef<HTMLDivElement | null>(null);
  const waveBarsRef = useRef<Array<SVGLineElement | null>>([]);
  const speakingRef = useRef(false);
  const mutedRef = useRef(false);
  const lastVibeAtRef = useRef(0);
  const latestLevelRef = useRef(0);

  const applyAudioTelemetry = useCallback((level: number, isModel: boolean) => {
    latestLevelRef.current = level;
    const clamped = Math.max(0, Math.min(1, level));

    // Radial soundwave bars around hovering pen
    for (let i = 0; i < WAVE_BAR_COUNT; i++) {
      const bar = waveBarsRef.current[i];
      if (!bar) continue;
      const angle = (i / WAVE_BAR_COUNT) * Math.PI * 2;
      const harmonic = 0.55 + 0.45 * Math.sin(performance.now() * 0.012 + i * 1.15);
      const len = 3 + clamped * 16 * harmonic;
      const r1 = 36;
      const r2 = r1 + len;
      const x1 = 56 + Math.cos(angle) * r1;
      const y1 = 56 + Math.sin(angle) * r1;
      const x2 = 56 + Math.cos(angle) * r2;
      const y2 = 56 + Math.sin(angle) * r2;
      bar.setAttribute("x1", x1.toFixed(1));
      bar.setAttribute("y1", y1.toFixed(1));
      bar.setAttribute("x2", x2.toFixed(1));
      bar.setAttribute("y2", y2.toFixed(1));
      bar.style.opacity = (0.28 + clamped * 0.72).toFixed(2);
    }

    // Concentric wave rings
    if (ringInnerRef.current) {
      const s = 1 + clamped * 0.36;
      ringInnerRef.current.style.transform = `scale(${s.toFixed(3)})`;
      ringInnerRef.current.style.opacity = (0.22 + clamped * 0.65).toFixed(2);
    }
    if (ringOuterRef.current) {
      const s = 1.06 + clamped * 0.62;
      ringOuterRef.current.style.transform = `scale(${s.toFixed(3)})`;
      ringOuterRef.current.style.opacity = (0.1 + clamped * 0.45).toFixed(2);
    }

    // Real-time pen vibration transform driven by voice sound level
    if (orbRef.current) {
      if (clamped > 0.06 && !mutedRef.current) {
        const now = performance.now();
        const jx = Math.sin(now * 0.08) * clamped * 2.8;
        const jy = Math.cos(now * 0.095) * clamped * 2.4;
        const rot = Math.sin(now * 0.06) * clamped * 6.5;
        const sc = 1 + clamped * 0.08;
        orbRef.current.style.transform = `translate(${jx.toFixed(2)}px, ${jy.toFixed(2)}px) rotate(${rot.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
      } else {
        orbRef.current.style.transform = "translate(0px, 0px) rotate(0deg) scale(1)";
      }
    }

    // Gentle hardware haptic pulse on strong vocal onset
    if (!isModel && !mutedRef.current && clamped > 0.35) {
      const now = Date.now();
      if (now - lastVibeAtRef.current > 1800) {
        lastVibeAtRef.current = now;
        pulseHaptic(8);
      }
    }
  }, []);

  const hangUp = useCallback(() => {
    pulseHaptic(10);
    engineRef.current?.end("user");
    onStatusUpdate?.(null);
    onClose();
  }, [onClose, onStatusUpdate]);

  useEffect(() => {
    const engine = new QuillLiveEngine({
      sessionId,
      callbacks: {
        onPhase: (p) => setPhase(p),
        onStatus: (s) => {
          setStatus(s);
          onStatusUpdate?.(s);
        },
        onInterim: () => {},
        onLine: () => {
          setLines((prev) => [...prev, { who: "quill", text: "" }]);
        },
        onSpeaking: (v) => {
          speakingRef.current = v;
          setSpeaking(v);
        },
        onMicLevel: (level) => {
          if (!speakingRef.current) {
            applyAudioTelemetry(mutedRef.current ? 0 : level, false);
          }
        },
        onVoiceLevel: (level) => {
          if (speakingRef.current || level > 0.04) {
            applyAudioTelemetry(level, true);
          }
        },
        onError: (msg, code) => {
          setError({ msg, code });
          onStatusUpdate?.(null);
        },
        onTranscript: () => {
          onStatusUpdate?.(null);
        },
        onToolStatus: (tool) => {
          if (tool.startsWith("app:")) {
            const name = tool.slice(4);
            const label = APP_TOOL_LABELS[name] || "Updating…";
            setAppTool(label);
            onStatusUpdate?.(label);
            window.setTimeout(() => setAppTool(""), 4000);
          } else if (tool.startsWith("tool:")) {
            pulseHaptic(10);
          }
        },
        onSessionRefresh: (sid) => {
          if (sid) onSessionRefresh?.(sid);
        },
        onDocument: (doc) => {
          pulseHaptic([16, 28, 20]);
          onDocument?.(doc);
        },
        onInteractionStatus: (ist) => {
          setThinkingLive(ist === "IN_PROGRESS");
        },
        onAppTool: onAppTool
          ? async (call) => {
              try {
                return await onAppTool(call);
              } catch (e) {
                return {
                  ok: false,
                  summary: `Action failed: ${(e as { message?: string })?.message || "unknown"}`,
                };
              }
            }
          : undefined,
      },
    });
    engineRef.current = engine;
    void engine.start();

    return () => {
      engine.stop();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hangUp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hangUp]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    engineRef.current?.setMuted(next);
    pulseHaptic(10);
    if (next) applyAudioTelemetry(0, false);
  }, [muted, applyAudioTelemetry]);

  const isReconnecting =
    status.toLowerCase().includes("reconnect") ||
    (phase === "connecting" && lines.length > 0);

  const chipText = useMemo(() => {
    if (error) return "Voice error";
    if (isReconnecting) return "Reconnecting…";
    if (phase === "checking" || phase === "connecting") return "Connecting…";
    if (status && /creating|updating|searching|reading|margins|pages/i.test(status)) {
      return status;
    }
    if (appTool) return appTool;
    if (thinkingLive) return "Working…";
    if (speaking) return "Speaking";
    if (muted) return "Muted";
    return "Listening";
  }, [error, isReconnecting, phase, status, appTool, thinkingLive, speaking, muted]);

  const waveStroke = muted ? "#a1a1aa" : speaking ? "#10b981" : "#18181b";

  return (
    <div
      className="flex flex-col items-center justify-end w-full pointer-events-none select-none pb-1"
      role="region"
      aria-label="Voice Assistant"
    >
      {/* Compact single-line error chip only if connection/mic failed */}
      {error && (
        <div
          className="pointer-events-auto mb-1.5 px-3 py-1.5 rounded-full bg-red-50 border border-red-200 text-red-900 text-[12px] font-semibold flex items-center gap-2 shadow-sm max-w-[92vw]"
          role="alert"
        >
          <span className="truncate">{error.msg}</span>
          {error.code !== "no-key" && error.code !== "no-relay" && (
            <button
              type="button"
              onClick={onRetry}
              className="px-2 py-0.5 rounded-full bg-zinc-900 text-white text-[11px] font-bold hover:bg-zinc-700 shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-red-500 hover:text-red-800 shrink-0 cursor-pointer"
            aria-label="Dismiss voice error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Single hovering pen with live radial sound waves & micro mute/stop controls — ZERO window/card */}
      {!error && (
        <div className="pointer-events-auto flex flex-col items-center gap-1 animate-pop-in">
          <div className="relative flex items-center justify-center gap-2.5">
            {/* Mute micro-button */}
            <button
              type="button"
              onClick={toggleMute}
              className={`w-9 h-9 rounded-full border shadow-sm flex items-center justify-center transition active:scale-95 cursor-pointer ${
                muted
                  ? "bg-amber-50 border-amber-300 text-amber-800"
                  : "bg-white/95 border-zinc-200 text-zinc-700 hover:bg-zinc-100"
              }`}
              title={muted ? "Unmute" : "Mute"}
              aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            {/* Floating Pen + Real-Time Wave Halo */}
            <div className="relative w-24 h-24 flex items-center justify-center">
              {/* Outer concentric sonar wave */}
              <div
                ref={ringOuterRef}
                className={`absolute inset-2 rounded-full border pointer-events-none transition-opacity duration-75 ${
                  speaking ? "border-emerald-400/55" : "border-zinc-400/45"
                }`}
                style={{ transform: "scale(1.06)", opacity: 0.14 }}
                aria-hidden="true"
              />
              {/* Inner reactive wave ring */}
              <div
                ref={ringInnerRef}
                className={`absolute inset-4 rounded-full border-2 pointer-events-none transition-opacity duration-75 ${
                  speaking ? "border-emerald-500/75" : "border-zinc-500/60"
                }`}
                style={{ transform: "scale(1)", opacity: 0.25 }}
                aria-hidden="true"
              />

              {/* Real-time 16-ray radial sound wave visualizer */}
              <svg
                viewBox="0 0 112 112"
                className="absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              >
                {Array.from({ length: WAVE_BAR_COUNT }).map((_, i) => {
                  const angle = (i / WAVE_BAR_COUNT) * Math.PI * 2;
                  const x1 = 56 + Math.cos(angle) * 36;
                  const y1 = 56 + Math.sin(angle) * 36;
                  const x2 = 56 + Math.cos(angle) * 39;
                  const y2 = 56 + Math.sin(angle) * 39;
                  return (
                    <line
                      key={i}
                      ref={(el) => {
                        waveBarsRef.current[i] = el;
                      }}
                      x1={x1.toFixed(1)}
                      y1={y1.toFixed(1)}
                      x2={x2.toFixed(1)}
                      y2={y2.toFixed(1)}
                      stroke={waveStroke}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      style={{ opacity: 0.3 }}
                    />
                  );
                })}
              </svg>

              {/* Floating tactile vibrating pen */}
              <button
                ref={orbRef}
                type="button"
                onClick={toggleMute}
                className={`relative z-10 w-14 h-14 rounded-full flex items-center justify-center shadow-[0_10px_28px_-4px_rgba(24,24,27,0.45)] border-2 transition-colors cursor-pointer ${
                  muted
                    ? "bg-zinc-700 border-zinc-500 text-zinc-200"
                    : speaking
                    ? "bg-emerald-600 border-emerald-300 text-white"
                    : "bg-zinc-900 border-zinc-700 text-white"
                } ${!muted && phase === "live" ? "qb-pen-vibrate-active" : ""}`}
                title={muted ? "Tap to unmute" : "Tap to mute"}
                aria-label={muted ? "Voice muted — tap to unmute" : "Voice active — tap to mute"}
              >
                <QuillPen
                  className="w-9 h-9"
                  active={phase === "live"}
                  speaking={speaking}
                  muted={muted}
                />
              </button>
            </div>

            {/* Stop micro-button */}
            <button
              type="button"
              onClick={hangUp}
              className="w-9 h-9 rounded-full bg-red-600 hover:bg-red-700 text-white shadow-sm flex items-center justify-center transition active:scale-95 cursor-pointer"
              title="Stop voice"
              aria-label="Stop voice"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Punchy status update chip (paper creation / tool feedback / listening) */}
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-tight shadow-sm border ${
              speaking
                ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                : isReconnecting
                ? "bg-amber-50 border-amber-300 text-amber-900"
                : "bg-white/95 border-zinc-200 text-zinc-800"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                muted
                  ? "bg-zinc-400"
                  : speaking
                  ? "bg-emerald-600 animate-ping"
                  : isReconnecting
                  ? "bg-amber-500 animate-pulse"
                  : "bg-emerald-600 animate-pulse"
              }`}
            />
            {chipText}
          </span>
        </div>
      )}
    </div>
  );
}
