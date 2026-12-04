"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "@/components/icons";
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
  /** Active chat/paper/thinking preferences for voice-triggered papers. */
  chatModel?: string;
  paperModel?: string;
  thinkingLevel?: string;
  /** Execute UI navigation / composer actions triggered by voice. */
  onAppTool?: (
    call: { id: string; name: string; args: Record<string, unknown> }
  ) => Promise<{ ok: boolean; summary: string }>;
}

const APP_TOOL_LABELS: Record<string, string> = {
  open_view: "Opening view…",
  set_composer_draft: "Updating draft…",
  send_chat_message: "Sending to chat…",
  show_note: "Updating…",
};

const WAVE_BAR_COUNT = 20;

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
  chatModel,
  paperModel,
  thinkingLevel,
  onAppTool,
}: QuillLiveProps) {
  const [liveId, setLiveId] = useState(0);

  const startLive = useCallback(() => {
    pulseHaptic(14);
    setLiveId((c) => c + 1);
  }, []);

  // Idle state: ONLY a single circular pen icon hovering neatly above the prompt bar.
  if (!liveId) {
    return (
      <div className="flex justify-center sm:justify-end w-full pointer-events-none">
        <button
          type="button"
          onClick={startLive}
          className="pointer-events-auto relative w-11 h-11 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white inline-flex items-center justify-center shadow-[0_8px_22px_-4px_rgba(24,24,27,0.38)] hover:shadow-[0_12px_28px_-4px_rgba(24,24,27,0.48)] active:scale-95 transition border border-zinc-700/80 cursor-pointer"
          title="Voice assistant"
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
      chatModel={chatModel}
      paperModel={paperModel}
      thinkingLevel={thinkingLevel}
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
  chatModel,
  paperModel,
  thinkingLevel,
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
  const bandsRef = useRef<number[]>(Array(WAVE_BAR_COUNT).fill(0));
  const speakingRef = useRef(false);
  const mutedRef = useRef(false);
  const lastVibeAtRef = useRef(0);

  const renderWaveAndVibration = useCallback((level: number, isModel: boolean) => {
    const clamped = Math.max(0, Math.min(1, level));
    const bands = bandsRef.current;

    // Real-time 20-ray radial soundwave captured from mic/speaker spectrum
    for (let i = 0; i < WAVE_BAR_COUNT; i++) {
      const bar = waveBarsRef.current[i];
      if (!bar) continue;
      const angle = (i / WAVE_BAR_COUNT) * Math.PI * 2 - Math.PI / 2;
      const spectrumVal = bands[i] ?? clamped;
      const energy = Math.max(clamped * 0.65, spectrumVal);
      const len = 3.5 + energy * 18;
      const r1 = 35;
      const r2 = r1 + len;
      const x1 = 56 + Math.cos(angle) * r1;
      const y1 = 56 + Math.sin(angle) * r1;
      const x2 = 56 + Math.cos(angle) * r2;
      const y2 = 56 + Math.sin(angle) * r2;
      bar.setAttribute("x1", x1.toFixed(1));
      bar.setAttribute("y1", y1.toFixed(1));
      bar.setAttribute("x2", x2.toFixed(1));
      bar.setAttribute("y2", y2.toFixed(1));
      bar.style.opacity = (0.28 + energy * 0.72).toFixed(2);
    }

    // Concentric reactive sonar rings
    if (ringInnerRef.current) {
      const s = 1 + clamped * 0.38;
      ringInnerRef.current.style.transform = `scale(${s.toFixed(3)})`;
      ringInnerRef.current.style.opacity = (0.2 + clamped * 0.68).toFixed(2);
    }
    if (ringOuterRef.current) {
      const s = 1.06 + clamped * 0.66;
      ringOuterRef.current.style.transform = `scale(${s.toFixed(3)})`;
      ringOuterRef.current.style.opacity = (0.1 + clamped * 0.46).toFixed(2);
    }

    // Physical + visual pen vibration directly reactive to acoustic energy
    if (orbRef.current) {
      if (clamped > 0.05 && !mutedRef.current) {
        const now = performance.now();
        const jx = Math.sin(now * 0.09) * clamped * 3.1;
        const jy = Math.cos(now * 0.11) * clamped * 2.6;
        const rot = Math.sin(now * 0.07) * clamped * 7.5;
        const sc = 1 + clamped * 0.1;
        orbRef.current.style.transform = `translate(${jx.toFixed(2)}px, ${jy.toFixed(2)}px) rotate(${rot.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
      } else {
        orbRef.current.style.transform = "translate(0px, 0px) rotate(0deg) scale(1)";
      }
    }

    // Subtle device haptic vibration pulse on strong vocal onset
    if (!isModel && !mutedRef.current && clamped > 0.34) {
      const now = Date.now();
      if (now - lastVibeAtRef.current > 1500) {
        lastVibeAtRef.current = now;
        pulseHaptic(10);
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
      chatModel,
      paperModel,
      thinkingLevel,
      callbacks: {
        onPhase: (p) => setPhase(p),
        onStatus: (s) => {
          setStatus(s);
          onStatusUpdate?.(s);
        },
        onInterim: () => {},
        onLine: (line) => {
          setLines((prev) => [...prev, line]);
        },
        onSpeaking: (v) => {
          speakingRef.current = v;
          setSpeaking(v);
        },
        onAudioBands: (bands, isModel) => {
          if (mutedRef.current && !isModel) {
            bandsRef.current = Array(WAVE_BAR_COUNT).fill(0);
            return;
          }
          if (isModel || !speakingRef.current) {
            bandsRef.current = bands;
          }
        },
        onMicLevel: (level) => {
          if (!speakingRef.current) {
            renderWaveAndVibration(mutedRef.current ? 0 : level, false);
          }
        },
        onVoiceLevel: (level) => {
          if (speakingRef.current || level > 0.04) {
            renderWaveAndVibration(level, true);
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
            window.setTimeout(() => setAppTool(""), 3200);
          } else if (tool.startsWith("tool:")) {
            pulseHaptic(12);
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
    engineRef.current?.setModelPrefs({ chatModel, paperModel, thinkingLevel });
  }, [chatModel, paperModel, thinkingLevel]);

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
    if (next) {
      bandsRef.current = Array(WAVE_BAR_COUNT).fill(0);
      renderWaveAndVibration(0, false);
    }
  }, [muted, renderWaveAndVibration]);

  const isReconnecting =
    status.toLowerCase().includes("reconnect") ||
    (phase === "connecting" && lines.length > 0);

  const statusWhisper = useMemo(() => {
    if (error) return "Voice error";
    if (isReconnecting) return "Reconnecting…";
    if (phase === "checking" || phase === "connecting") return "Connecting…";
    if (
      status &&
      /creating|updating|searching|reading|ready|updated|margins|pages|working/i.test(status)
    ) {
      return status;
    }
    if (appTool) return appTool;
    if (thinkingLive) return "Creating paper…";
    if (speaking) return "Speaking";
    if (muted) return "Muted";
    return "Listening";
  }, [error, isReconnecting, phase, status, appTool, thinkingLive, speaking, muted]);

  const waveStroke = muted ? "#a1a1aa" : speaking ? "#10b981" : "#18181b";

  return (
    <div
      className="flex flex-col items-center justify-end w-full pointer-events-none select-none pb-0.5"
      role="region"
      aria-label="Voice Assistant"
    >
      {/* Compact dismiss/retry line only when mic/connection failed */}
      {error && (
        <div
          className="pointer-events-auto mb-1.5 px-3 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-[12px] font-semibold flex items-center gap-2 shadow-sm max-w-[92vw]"
          role="alert"
        >
          <span className="truncate">{error.msg}</span>
          {error.code !== "no-key" && error.code !== "no-relay" && (
            <button
              type="button"
              onClick={onRetry}
              className="px-2.5 py-0.5 rounded-lg bg-zinc-900 text-white text-[11px] font-bold hover:bg-zinc-700 shrink-0 cursor-pointer"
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

      {/* Single hovering pen with live acoustic soundwave field & frameless status — ZERO card or button bar */}
      {!error && (
        <div className="pointer-events-auto flex flex-col items-center animate-pop-in">
          <div className="relative w-24 h-24 flex items-center justify-center">
            {/* Outer concentric sonar wave */}
            <div
              ref={ringOuterRef}
              className={`absolute inset-1.5 rounded-full border pointer-events-none transition-opacity duration-75 ${
                speaking ? "border-emerald-400/55" : "border-zinc-400/45"
              }`}
              style={{ transform: "scale(1.06)", opacity: 0.14 }}
              aria-hidden="true"
            />
            {/* Inner reactive wave ring */}
            <div
              ref={ringInnerRef}
              className={`absolute inset-3.5 rounded-full border-2 pointer-events-none transition-opacity duration-75 ${
                speaking ? "border-emerald-500/75" : "border-zinc-500/60"
              }`}
              style={{ transform: "scale(1)", opacity: 0.25 }}
              aria-hidden="true"
            />

            {/* Real-time 20-ray frequency soundwave visualizer */}
            <svg
              viewBox="0 0 112 112"
              className="absolute inset-0 w-full h-full pointer-events-none"
              aria-hidden="true"
            >
              {Array.from({ length: WAVE_BAR_COUNT }).map((_, i) => {
                const angle = (i / WAVE_BAR_COUNT) * Math.PI * 2 - Math.PI / 2;
                const x1 = 56 + Math.cos(angle) * 35;
                const y1 = 56 + Math.sin(angle) * 35;
                const x2 = 56 + Math.cos(angle) * 38.5;
                const y2 = 56 + Math.sin(angle) * 38.5;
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

            {/* Hovering tactile vibrating pen (tap to mute/unmute) */}
            <button
              ref={orbRef}
              type="button"
              onClick={toggleMute}
              className={`relative z-10 w-14 h-14 rounded-full flex items-center justify-center shadow-[0_12px_30px_-4px_rgba(24,24,27,0.48)] border-2 transition-colors cursor-pointer ${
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

            {/* Discreet close control on the top-right edge of the wave */}
            <button
              type="button"
              onClick={hangUp}
              className="absolute top-1.5 right-1.5 z-20 w-6 h-6 rounded-full bg-zinc-900/90 hover:bg-red-600 text-white shadow-md flex items-center justify-center transition border border-white/80 cursor-pointer"
              title="Stop voice"
              aria-label="Stop voice"
            >
              <X className="w-3 h-3" strokeWidth={2.5} />
            </button>
          </div>

          {/* Frameless floating whisper beneath the pen */}
          <span
            role="status"
            aria-live="polite"
            className={`text-[11px] font-semibold tracking-tight leading-none -mt-1 ${
              speaking
                ? "text-emerald-700"
                : isReconnecting
                ? "text-amber-700"
                : "text-zinc-500"
            }`}
          >
            {statusWhisper}
          </span>
        </div>
      )}
    </div>
  );
}
