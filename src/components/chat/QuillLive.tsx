"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyRound, X } from "@/components/icons";
import QuillPen from "./QuillPen";
import {
  QuillLiveEngine,
  type LiveDocumentLanded,
  type LiveDocumentSnapshot,
  type LiveLine,
  type LivePhase,
} from "@/lib/live";

import type { ComposeIntake, SkillEvent, TeacherMemoryProfile } from "@/lib/api";

export interface QuillLiveProps {
  /** Places voice notes in composer if user wants a draft. */
  onHandoff?: (text: string) => void;
  /** Opens Settings when key/mic needs attention. */
  onOpenSettings?: () => void;
  /** Active chat session id (auto-created on demand when null). */
  sessionId?: string | null;
  /** Active chat session title. */
  sessionTitle?: string | null;
  /** Live context summary (teacher profile, intake, active document, recent chat). */
  sessionContext?: string;
  /** Active HTML document snapshot for stateless serverless recovery. */
  documentSnapshot?: LiveDocumentSnapshot | null;
  /** Recent chat turns hydrated on cold serverless instances. */
  sessionHistory?: Array<{ role: "teacher" | "assistant"; text: string }>;
  /** Current paper intake fields. */
  intake?: Partial<ComposeIntake> | null;
  /** Local saved papers index for recall_papers. */
  memoryIndex?: Array<Record<string, unknown>>;
  /** Selected template id & HTML if chosen. */
  templateId?: string | null;
  templateBaseHtml?: string | null;
  /** Live in-chat sync callbacks. */
  onLiveInterim?: (who: "you" | "quill" | null, text: string) => void;
  onCommittedLine?: (line: LiveLine & { id: string }) => void;
  onLiveThought?: (text: string) => void;
  onToolProgress?: (ev: SkillEvent) => void;
  onRecallSession?: (chatId: string, title?: string) => void;
  onActiveChange?: (active: boolean) => void;
  /** Fired when a paper/document lands or is updated mid-call. */
  onDocument?: (doc: LiveDocumentLanded) => void;
  /** Fired whenever a voice tool creates or mutates session state. */
  onSessionRefresh?: (sessionId: string) => void;
  /** Fired when voice learns and saves teacher profile/context facts. */
  onProfileSaved?: (profile: TeacherMemoryProfile) => void;
  /** Real-time compact status string for chat/player progress updates. */
  onStatusUpdate?: (msg: string | null) => void;
  /** Quick preview/export callbacks (optional). */
  onOpenPreview?: () => void;
  onSavePdf?: () => void;
  onPrintDoc?: () => void;
  /** Active chat/paper/voice/thinking preferences for voice sessions. */
  chatModel?: string;
  paperModel?: string;
  voiceModel?: string;
  thinkingLevel?: string;
  includeThoughts?: boolean;
  smartArgue?: boolean;
  /** Execute UI navigation / composer actions triggered by voice. */
  onAppTool?: (
    call: { id: string; name: string; args: Record<string, unknown> }
  ) => Promise<{ ok: boolean; summary: string }>;
}

const APP_TOOL_LABELS: Record<string, string> = {
  open_view: "Opening view…",
  export_document: "Exporting document…",
  select_template: "Selecting template…",
  set_composer_draft: "Drafting prompt…",
  send_chat_message: "Sending message…",
  show_note: "Updating note…",
};

const VOICE_TOOL_LABELS: Record<string, string> = {
  create_document: "Generating document…",
  update_section: "Updating section…",
  append_content: "Adding content…",
  rewrite_block: "Rewriting section…",
  read_document: "Reading document…",
  get_session_context: "Checking workspace…",
  search_curriculum: "Searching curriculum…",
  web_search: "Researching sources…",
  save_teacher_context: "Saving teaching context…",
  recall_papers: "Searching saved papers…",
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

export default function QuillLive(props: QuillLiveProps) {
  const {
    onHandoff,
    onOpenSettings,
    sessionId,
    sessionTitle,
    sessionContext,
    documentSnapshot,
    sessionHistory,
    intake,
    memoryIndex,
    templateId,
    templateBaseHtml,
    onLiveInterim,
    onCommittedLine,
    onLiveThought,
    onToolProgress,
    onRecallSession,
    onActiveChange,
    onDocument,
    onSessionRefresh,
    onProfileSaved,
    onStatusUpdate,
    onOpenPreview,
    onSavePdf,
    onPrintDoc,
    chatModel,
    paperModel,
    voiceModel,
    thinkingLevel,
    includeThoughts,
    smartArgue,
    onAppTool,
  } = props;
  const [liveId, setLiveId] = useState(0);

  const startLive = useCallback(() => {
    pulseHaptic(14);
    onActiveChange?.(true);
    setLiveId((c) => c + 1);
  }, [onActiveChange]);

  // Idle state: high-contrast, elder-friendly voice button hovering above the prompt bar.
  if (!liveId) {
    return (
      <div className="flex justify-center sm:justify-end w-full pointer-events-none">
        <button
          type="button"
          onClick={startLive}
          className="pointer-events-auto relative min-h-[46px] px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white inline-flex items-center gap-2 shadow-[0_8px_22px_-4px_rgba(24,24,27,0.38)] hover:shadow-[0_12px_28px_-4px_rgba(24,24,27,0.48)] active:scale-95 transition border border-zinc-700/80 cursor-pointer"
          title="Start Voice Mode"
          aria-label="Start Voice Mode"
        >
          <QuillPen className="w-6 h-6 shrink-0" />
          <span className="text-[13.5px] font-bold tracking-tight whitespace-nowrap">
            Voice Mode
          </span>
        </button>
      </div>
    );
  }

  return (
    <FloatingVoicePen
      key={liveId}
      sessionId={sessionId}
      sessionTitle={sessionTitle}
      sessionContext={sessionContext}
      documentSnapshot={documentSnapshot}
      sessionHistory={sessionHistory}
      intake={intake}
      memoryIndex={memoryIndex}
      templateId={templateId}
      templateBaseHtml={templateBaseHtml}
      onLiveInterim={onLiveInterim}
      onCommittedLine={onCommittedLine}
      onLiveThought={onLiveThought}
      onToolProgress={onToolProgress}
      onRecallSession={onRecallSession}
      onHandoff={onHandoff}
      onOpenSettings={onOpenSettings}
      onDocument={onDocument}
      onSessionRefresh={onSessionRefresh}
      onProfileSaved={onProfileSaved}
      onStatusUpdate={onStatusUpdate}
      onOpenPreview={onOpenPreview}
      onSavePdf={onSavePdf}
      onPrintDoc={onPrintDoc}
      chatModel={chatModel}
      paperModel={paperModel}
      voiceModel={voiceModel}
      thinkingLevel={thinkingLevel}
      includeThoughts={includeThoughts}
      smartArgue={smartArgue}
      onAppTool={onAppTool}
      onClose={() => {
        onStatusUpdate?.(null);
        onLiveInterim?.(null, "");
        onLiveThought?.("");
        onActiveChange?.(false);
        setLiveId(0);
      }}
      onRetry={() => setLiveId((c) => c + 1)}
    />
  );
}

function FloatingVoicePen({
  sessionId,
  sessionTitle,
  sessionContext,
  documentSnapshot,
  sessionHistory,
  intake,
  memoryIndex,
  templateId,
  templateBaseHtml,
  onLiveInterim,
  onCommittedLine,
  onLiveThought,
  onToolProgress,
  onRecallSession,
  onHandoff: _onHandoff,
  onOpenSettings,
  onDocument,
  onSessionRefresh,
  onProfileSaved,
  onStatusUpdate,
  onOpenPreview: _onOpenPreview,
  onSavePdf: _onSavePdf,
  onPrintDoc: _onPrintDoc,
  chatModel,
  paperModel,
  voiceModel,
  thinkingLevel,
  includeThoughts,
  smartArgue,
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
  const thoughtTimerRef = useRef<number | null>(null);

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
      sessionTitle,
      sessionContext,
      documentSnapshot,
      sessionHistory,
      intake,
      memoryIndex,
      templateId,
      templateBaseHtml,
      chatModel,
      paperModel,
      voiceModel,
      thinkingLevel,
      includeThoughts,
      smartArgue,
      callbacks: {
        onPhase: (p) => setPhase(p),
        onStatus: (s) => {
          setStatus(s);
          onStatusUpdate?.(s);
        },
        onInterim: (who, text) => {
          onLiveInterim?.(text ? who : null, text);
        },
        onThought: (text) => {
          onLiveThought?.(text.slice(-320));
          if (thoughtTimerRef.current) window.clearTimeout(thoughtTimerRef.current);
          thoughtTimerRef.current = window.setTimeout(() => onLiveThought?.(""), 9000);
        },
        onLine: (line) => {
          setLines((prev) => [...prev, line]);
        },
        onCommittedLine: (line) => {
          onCommittedLine?.(line);
        },
        onToolProgress: (ev) => {
          onToolProgress?.(ev);
        },
        onRecallSession: (chatId, title) => {
          onRecallSession?.(chatId, title);
        },
        onSpeaking: (v) => {
          speakingRef.current = v;
          setSpeaking(v);
          if (!v) {
            bandsRef.current = Array(WAVE_BAR_COUNT).fill(0);
            renderWaveAndVibration(0, false);
          }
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
          onLiveInterim?.(null, "");
          onLiveThought?.("");
          onStatusUpdate?.(null);
        },
        onTranscript: () => {
          onLiveInterim?.(null, "");
          onLiveThought?.("");
          onStatusUpdate?.(null);
        },
        onToolStatus: (tool) => {
          if (tool.startsWith("app:")) {
            const name = tool.slice(4);
            const label = APP_TOOL_LABELS[name] || "Updating…";
            setAppTool(label);
            onStatusUpdate?.(label);
            window.setTimeout(() => setAppTool(""), 3500);
          } else if (tool.startsWith("tool:")) {
            const name = tool.slice(5);
            const label = VOICE_TOOL_LABELS[name] || `Running ${name}…`;
            setAppTool(label);
            onStatusUpdate?.(label);
            pulseHaptic([12, 20]);
            window.setTimeout(() => setAppTool(""), 4000);
          }
        },
        onProfileSaved: (profile) => {
          onProfileSaved?.(profile);
        },
        onSessionRefresh: (sid) => {
          if (sid) onSessionRefresh?.(sid);
        },
        onDocument: (doc) => {
          pulseHaptic([16, 28, 20]);
          const doneMsg = "Document ready";
          setAppTool(doneMsg);
          onStatusUpdate?.(doneMsg);
          window.setTimeout(() => setAppTool(""), 4500);
          onDocument?.(doc);
        },
        onInteractionStatus: (ist) => {
          setThinkingLive(ist === "IN_PROGRESS");
          if (ist === "IDLE") {
            if (thoughtTimerRef.current) window.clearTimeout(thoughtTimerRef.current);
            thoughtTimerRef.current = window.setTimeout(() => onLiveThought?.(""), 3200);
          }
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
      if (thoughtTimerRef.current) window.clearTimeout(thoughtTimerRef.current);
      engine.stop();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setSessionId(sessionId);
  }, [sessionId]);

  useEffect(() => {
    engineRef.current?.setSessionContext(sessionContext);
  }, [sessionContext]);

  useEffect(() => {
    engineRef.current?.setDocumentSnapshot(documentSnapshot, sessionTitle);
  }, [documentSnapshot, sessionTitle]);

  useEffect(() => {
    engineRef.current?.setWorkspaceState({
      sessionHistory,
      intake,
      memoryIndex,
      templateId,
      templateBaseHtml,
    });
  }, [sessionHistory, intake, memoryIndex, templateId, templateBaseHtml]);

  useEffect(() => {
    engineRef.current?.setModelPrefs({
      chatModel,
      paperModel,
      voiceModel,
      thinkingLevel,
      includeThoughts,
      smartArgue,
    });
  }, [chatModel, paperModel, voiceModel, thinkingLevel, includeThoughts, smartArgue]);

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
    /reconnect/i.test(status) ||
    (phase === "connecting" && lines.length > 0);

  const statusWhisper = useMemo(() => {
    if (error) return "Voice error";
    if (isReconnecting) return "Reconnecting…";
    if (phase === "checking" || phase === "connecting") return "Connecting…";
    if (appTool) return appTool;
    if (
      status &&
      /generating|updating|searching|reading|checking|ready|working|connecting|opening|switching|document|workspace/i.test(
        status
      )
    ) {
      return status;
    }
    if (thinkingLive) return "Thinking…";
    if (speaking) return "Speaking (speak to interrupt)";
    if (muted) return "Mic muted";
    return "Listening…";
  }, [error, isReconnecting, phase, status, appTool, thinkingLive, speaking, muted]);

  const waveStroke = muted ? "#a1a1aa" : speaking ? "#10b981" : "#18181b";

  return (
    <div
      className="flex flex-col items-center justify-end w-full pointer-events-none select-none pb-0.5"
      role="region"
      aria-label="Voice Mode"
    >
      {/* Compact dismiss/retry line only when mic/connection failed */}
      {error && (
        <div
          className="pointer-events-auto mb-1.5 px-3.5 py-2.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-[13px] font-semibold flex items-center gap-2.5 shadow-sm max-w-[94vw]"
          role="alert"
        >
          <span className="truncate">{error.msg}</span>
          {error.code === "key-leaked" ||
          error.code === "no-key" ||
          /leaked|1008|another api key|quota/i.test(error.msg) ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings?.();
              }}
              className="px-3.5 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12.5px] font-bold shrink-0 cursor-pointer flex items-center gap-1.5 shadow-xs transition"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Add API Key
            </button>
          ) : (
            error.code !== "no-relay" && (
              <button
                type="button"
                onClick={onRetry}
                className="px-3.5 min-h-[40px] rounded-xl bg-zinc-900 text-white text-[12.5px] font-bold hover:bg-zinc-700 shrink-0 cursor-pointer"
              >
                Retry
              </button>
            )
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-red-700 hover:text-red-900 hover:bg-red-100 shrink-0 cursor-pointer"
            aria-label="Close voice mode"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Live thoughts, transcripts & skills sync directly to the main chat window */}

      {/* Single hovering pen with live acoustic soundwave field & readable status */}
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
              title={muted ? "Tap to unmute mic" : "Tap to mute mic"}
              aria-label={muted ? "Mic muted — tap to unmute" : "Mic live — tap to mute"}
            >
              <QuillPen
                className="w-9 h-9"
                active={phase === "live"}
                speaking={speaking}
                muted={muted}
              />
            </button>

            {/* Accessible 44x44 close control on the top-right edge */}
            <button
              type="button"
              onClick={hangUp}
              className="absolute -top-2 -right-2 z-20 w-11 h-11 rounded-full flex items-center justify-center cursor-pointer"
              title="End voice session"
              aria-label="End voice session"
            >
              <span className="w-7 h-7 rounded-full bg-zinc-900/95 hover:bg-red-600 text-white shadow-md flex items-center justify-center transition border border-white/85">
                <X className="w-3.5 h-3.5" strokeWidth={2.5} />
              </span>
            </button>
          </div>

          {/* Readable status label beneath the pen */}
          <span
            role="status"
            aria-live="polite"
            className={`text-[12.5px] font-bold tracking-tight leading-snug -mt-0.5 px-2.5 py-0.5 rounded-full bg-white/90 border border-zinc-200/80 shadow-xs ${
              speaking
                ? "text-emerald-700"
                : isReconnecting
                ? "text-amber-700"
                : "text-zinc-700"
            }`}
          >
            {statusWhisper}
          </span>
        </div>
      )}
    </div>
  );
}
