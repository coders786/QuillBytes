"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, FileCheck, FileDown, Mic, MicOff, Printer, ShieldAlert, Square, X } from "@/components/icons";
import QuillPen from "./QuillPen";
import {
  QuillLiveEngine,
  type LiveDocumentLanded,
  type LiveLine,
  type LivePhase,
  type SelfTestReport,
} from "@/lib/live";

export interface QuillLiveProps {
  /** The session's words land in the composer as a draft. */
  onHandoff?: (text: string) => void;
  /** The Settings door — offered when the key is missing or rejected. */
  onOpenSettings?: () => void;
  /** Active chat session id (optional — new voice sessions create one automatically). */
  sessionId?: string | null;
  /** A document landed (or updated) mid-session — hot-reloads preview & session. */
  onDocument?: (doc: LiveDocumentLanded) => void;
  /** Quick preview/export doors right from the voice card. */
  onOpenPreview?: () => void;
  onSavePdf?: () => void;
  onPrintDoc?: () => void;
  /** Execute UI navigation / composer actions triggered by voice. */
  onAppTool?: (
    call: { id: string; name: string; args: Record<string, unknown> }
  ) => Promise<{ ok: boolean; summary: string }>;
}

function fmtClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function transcriptToDraft(lines: LiveLine[]): string {
  const body = lines
    .map((l) => `${l.who === "you" ? "Teacher" : "Quill"}: ${l.text}`)
    .join("\n");
  return `Voice session notes:\n${body}\n\nPlease create the document based on this.`;
}

const APP_TOOL_LABELS: Record<string, string> = {
  open_view: "Opening view",
  set_composer_draft: "Preparing prompt draft",
  send_chat_message: "Sending message",
  show_note: "Showing note",
};

export default function QuillLive({
  onHandoff,
  onOpenSettings,
  sessionId,
  onDocument,
  onOpenPreview,
  onSavePdf,
  onPrintDoc,
  onAppTool,
}: QuillLiveProps) {
  const [liveId, setLiveId] = useState(0);

  const startLive = useCallback(() => {
    setLiveId((c) => c + 1);
  }, []);

  if (!liveId) {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={startLive}
          className="relative h-[52px] pl-3.5 pr-4 rounded-full bg-zinc-900 text-white flex items-center gap-2.5 shadow-lg hover:bg-zinc-700 active:scale-95 transition group"
          title="Speak with Quill to create papers by voice"
          aria-label="Quill Live — voice paper studio"
        >
          <QuillMarkGlyph />
          <span className="text-[13px] font-bold tracking-wide">Quill Live</span>
          <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white group-hover:animate-pulse" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <QuillLiveSession
      key={liveId}
      sessionId={sessionId}
      onHandoff={onHandoff}
      onOpenSettings={onOpenSettings}
      onDocument={onDocument}
      onOpenPreview={onOpenPreview}
      onSavePdf={onSavePdf}
      onPrintDoc={onPrintDoc}
      onAppTool={onAppTool}
      onClose={() => setLiveId(0)}
      onRetry={() => setLiveId((c) => c + 1)}
    />
  );
}

function QuillLiveSession({
  sessionId,
  onHandoff,
  onOpenSettings: _onOpenSettings,
  onDocument,
  onOpenPreview,
  onSavePdf,
  onPrintDoc,
  onAppTool,
  onClose,
  onRetry,
}: QuillLiveProps & { onClose: () => void; onRetry: () => void }) {
  const [phase, setPhase] = useState<LivePhase>("checking");
  const [status, setStatus] = useState("Checking audio and microphone…");
  const [lines, setLines] = useState<LiveLine[]>([]);
  const [interimYou, setInterimYou] = useState("");
  const [interimQuill, setInterimQuill] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ msg: string; code: string } | null>(null);
  const [secs, setSecs] = useState(0);
  const [selfTest, setSelfTest] = useState<SelfTestReport | null>(null);
  const [appTool, setAppTool] = useState<string>("");
  const [docLanded, setDocLanded] = useState<LiveDocumentLanded | null>(null);
  const [, setLiveModel] = useState<string>("gemini-3.1-flash-live-preview");
  const [thinkingLive, setThinkingLive] = useState<boolean>(false);

  const engineRef = useRef<QuillLiveEngine | null>(null);
  const clockRef = useRef(0);
  const ringARef = useRef<HTMLDivElement | null>(null);
  const ringBRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const secsRef = useRef(0);
  const speakingRef = useRef(false);

  const paintRing = (
    ref: React.RefObject<HTMLDivElement | null>,
    level: number
  ) => {
    const el = ref.current;
    if (!el) return;
    const scale = 1 + Math.min(0.5, level * 0.5);
    const opacity = 0.25 + Math.min(0.4, level * 0.4);
    el.style.transform = `scale(${scale.toFixed(3)})`;
    el.style.opacity = opacity.toFixed(3);
  };

  const stopClock = useCallback(() => {
    if (clockRef.current) {
      window.clearInterval(clockRef.current);
      clockRef.current = 0;
    }
  }, []);

  const hangUp = useCallback(() => {
    engineRef.current?.end("user");
    setPhase("ended");
    setStatus("Session ended");
    stopClock();
  }, [stopClock]);

  // THE ENGINE MOUNT — the effect runs ONCE per session mount (this component
  // is keyed by liveId): the awaaz self-test fires inside start() (inside the
  // click gesture's async continuation), then the native Live leg opens. The
  // cleanup owns the engine — the mic light never outlives the UI.
  useEffect(() => {
    const engine = new QuillLiveEngine({
      sessionId,
      callbacks: {
        onPhase: (p) => setPhase(p),
        onStatus: (s) => setStatus(s),
        onInterim: (who, text) => {
          if (who === "you") setInterimYou(text);
          else setInterimQuill(text);
        },
        onLine: (line) => {
          setLines((prev) => [...prev, line]);
        },
        onSpeaking: (v) => {
          speakingRef.current = v;
          setSpeaking(v);
        },
        onMicLevel: (level) => {
          if (!speakingRef.current) {
            paintRing(ringARef, level);
            paintRing(ringBRef, level * 0.7);
          }
        },
        onVoiceLevel: (level) => {
          paintRing(ringARef, level);
          paintRing(ringBRef, level * 0.7);
        },
        onError: (msg, code) => {
          setError({ msg, code });
          stopClock();
        },
        onTranscript: (ls) => {
          setLines(ls);
          setPhase("ended");
          setStatus("Session ended");
          stopClock();
        },
        onSelfTest: (r) => {
          setSelfTest(r);
        },
        onToolStatus: (tool) => {
          if (tool.startsWith("app:")) {
            const name = tool.slice(4);
            setAppTool(APP_TOOL_LABELS[name] || name);
            window.setTimeout(() => setAppTool(""), 6000);
          }
        },
        onDocument: (doc) => {
          setDocLanded(doc);
          onDocument?.(doc);
        },
        onModelChange: (model) => {
          if (model) setLiveModel(model);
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
                  summary: `app error: ${(e as { message?: string })?.message || "unknown"}`,
                };
              }
            }
          : undefined,
      },
    });
    engineRef.current = engine;
    void engine.start();

    clockRef.current = window.setInterval(() => {
      secsRef.current += 1;
      setSecs(secsRef.current);
    }, 1000);

    return () => {
      stopClock();
      engine.stop();
      engineRef.current = null;
    };
    // the session's callbacks are mount-stable by design (this component
    // exists for exactly one session)
  }, []);

  // Esc ends the session like the stop button would.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        (phase === "live" || phase === "connecting" || phase === "checking")
      )
        hangUp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, hangUp]);

  // THE ROLLING CAPTIONS — always reading the newest line.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, interimYou, interimQuill]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
  }, [muted]);

  const handoff = useCallback(() => {
    if (onHandoff && lines.length) onHandoff(transcriptToDraft(lines));
    onClose();
  }, [lines, onHandoff, onClose]);

  // #108: the full browser-voice test — chime + speechSynthesis, runnable
  // while live (or after an error) without ending the session.
  const awaazCheck = useCallback(() => {
    void engineRef.current?.runSpeakerTest();
  }, []);

  const live = phase === "live" || phase === "connecting" || phase === "checking";
  const showInterim = interimYou || interimQuill;

  return (
    <div
      className="ml-auto w-full max-w-md rounded-[22px] border border-zinc-200 bg-white shadow-[0_2px_6px_rgba(0,0,0,0.04),0_18px_44px_-16px_rgba(0,0,0,0.22)] overflow-hidden animate-pop-in"
      role="region"
      aria-label="Quill Live — live awaaz session"
    >
      {/* THE HEAD — avatar with the real-loudness rings, who, how long */}
      <div className="flex items-center gap-3 px-3.5 py-3">
        <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
          <div
            ref={ringARef}
            className="absolute inset-0 rounded-full border border-emerald-400/50"
            style={{ transform: "scale(1)", opacity: 0.3 }}
            aria-hidden
          />
          <div
            ref={ringBRef}
            className="absolute inset-1.5 rounded-full border border-emerald-300/40"
            style={{ transform: "scale(1)", opacity: 0.2 }}
            aria-hidden
          />
          <div
            className={`relative w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center overflow-hidden ${
              phase === "connecting" || phase === "checking" ? "animate-pulse-soft" : ""
            }`}
          >
            <QuillPen className="w-8 h-8" />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-[13.5px] font-bold text-zinc-900 leading-none">Quill Live</p>
            <span
              className={`w-2 h-2 rounded-full ${
                phase === "live"
                  ? "bg-emerald-500 animate-pulse"
                  : phase === "connecting" || phase === "checking"
                  ? "bg-amber-500 animate-pulse"
                  : phase === "ended"
                  ? "bg-zinc-400"
                  : "bg-red-500"
              }`}
              aria-hidden
            />
            {live && (
              <span className="text-[11px] text-zinc-400 tabular-nums ml-0.5">
                {fmtClock(secs)}
              </span>
            )}
            <span className="text-[10.5px] font-medium text-emerald-700/80 truncate max-w-[140px]">
              · Voice Studio
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-zinc-500 leading-snug truncate" aria-live="polite">
            {phase === "checking"
              ? "Checking audio and microphone…"
              : phase === "connecting"
              ? "Starting voice studio…"
              : phase === "live"
              ? thinkingLive
                ? "Preparing your paper…"
                : speaking
                ? "Quill is speaking…"
                : muted
                ? "Microphone muted — tap mic to speak"
                : "Listening — tell me what paper you need"
              : phase === "ended"
              ? `Session ended · ${fmtClock(secs)}`
              : status}
          </p>
        </div>
        {live && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={awaazCheck}
              className="h-9 px-2.5 rounded-full text-[11px] font-bold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
              title="Run speaker sound test"
              aria-label="Test speaker output"
            >
              Speaker test
            </button>
            <button
              type="button"
              onClick={toggleMute}
              aria-pressed={muted}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                muted
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
              title={muted ? "Unmute microphone" : "Mute microphone"}
              aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={hangUp}
              className="w-9 h-9 rounded-full bg-red-600 hover:bg-red-500 active:scale-95 text-white flex items-center justify-center shadow-md transition"
              title="End voice session"
              aria-label="End voice session"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {(phase === "ended" || error) && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Close voice panel"
            aria-label="Close voice panel"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        )}
      </div>

      {/* THE BROWSER-VOICE TEST STRIP */}
      {selfTest && (phase === "checking" || phase === "connecting") && (
        <div className="border-t border-emerald-100 bg-emerald-50/60 px-3.5 py-2" role="status">
          <p className="text-[11.5px] text-emerald-900 font-medium leading-snug">
            {selfTest.toneOk
              ? "Audio ready — speaker check passed."
              : "Audio check failed — please check device sound settings."}
            {selfTest.voiceCount > 0 ? ` (${selfTest.voiceCount} system voices ready)` : ""}
          </p>
        </div>
      )}

      {/* THE APP-CONTROL CHIP */}
      {appTool && live && (
        <div className="border-t border-zinc-100 bg-zinc-50 px-3.5 py-1.5 animate-fade-in" role="status">
          <p className="text-[11.5px] text-zinc-600 font-medium">Quill · {appTool}…</p>
        </div>
      )}

      {/* THE CAPTIONS */}
      <div
        ref={scrollRef}
        className="max-h-24 overflow-y-auto sd-chat-scroll border-t border-zinc-100 px-3.5 py-2.5 space-y-1.5"
        aria-label="Live captions"
      >
        {lines.length === 0 && !showInterim && (
          <p className="text-[12px] text-zinc-400 text-center py-0.5">
            {phase === "ended" || error
              ? "No spoken dialogue was captured in this session."
              : "Say something like \"Make a Class 9 Science test on Force & Motion for 25 marks.\""}
          </p>
        )}
        {lines.map((l, i) => (
          <p
            key={i}
            className={`text-[12.5px] leading-snug ${
              l.who === "you" ? "text-zinc-500" : "text-zinc-900 font-medium"
            }`}
          >
            <span className="text-[9.5px] font-bold uppercase tracking-wider mr-1.5 text-zinc-400">
              {l.who === "you" ? "YOU" : "QUILL"}
            </span>
            {l.text}
          </p>
        ))}
        {interimYou && (
          <p className="text-[12.5px] leading-snug text-zinc-400 italic">
            <span className="text-[9.5px] font-bold uppercase tracking-wider mr-1.5 text-zinc-400 not-italic">
              YOU
            </span>
            {interimYou}
          </p>
        )}
        {interimQuill && (
          <p className="text-[12.5px] leading-snug text-zinc-800/80 italic">
            <span className="text-[9.5px] font-bold uppercase tracking-wider mr-1.5 text-zinc-400 not-italic">
              QUILL
            </span>
            {interimQuill}
          </p>
        )}
      </div>

      {/* THE LIVE LANDING PILL + ONE-TAP EXPORT DOORS */}
      {docLanded && (
        <div className="border-t border-emerald-100 bg-emerald-50/80 px-3.5 py-2.5 animate-fade-in" role="status">
          <div className="flex items-center gap-2">
            <FileCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <p className="flex-1 text-[12px] font-semibold text-emerald-950 leading-snug truncate">
              {docLanded.title || "Document"}
              {docLanded.pages ? ` · ${docLanded.pages} page${docLanded.pages > 1 ? "s" : ""}` : ""}
              {" — ready in studio"}
            </p>
          </div>
          {(onOpenPreview || onSavePdf || onPrintDoc) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {onOpenPreview && (
                <button
                  type="button"
                  onClick={onOpenPreview}
                  className="h-7 px-2.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100/70 inline-flex items-center gap-1 transition"
                >
                  <Eye className="w-3 h-3" />
                  Preview
                </button>
              )}
              {onSavePdf && (
                <button
                  type="button"
                  onClick={onSavePdf}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white inline-flex items-center gap-1 shadow-xs transition"
                >
                  <FileDown className="w-3 h-3" />
                  Save PDF
                </button>
              )}
              {onPrintDoc && (
                <button
                  type="button"
                  onClick={onPrintDoc}
                  className="h-7 px-2.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-50 inline-flex items-center gap-1 transition"
                >
                  <Printer className="w-3 h-3" />
                  Print
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* THE DOORS */}
      {phase === "ended" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-3.5 py-2.5">
          {lines.length > 0 && onHandoff && (
            <button
              type="button"
              onClick={handoff}
              className="h-9 px-3.5 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[12px] font-bold transition"
            >
              Send notes to chat
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-full border border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:border-zinc-400 text-[12px] font-bold transition"
          >
            Close
          </button>
        </div>
      )}

      {/* THE HONEST ERROR STRIP */}
      {error && (
        <div className="border-t border-red-100 bg-red-50/60 px-3.5 py-2.5 animate-fade-in" role="alert">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <p className="flex-1 text-[12.5px] leading-snug text-red-900 font-medium">
              {error.msg}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {error.code !== "no-key" && error.code !== "no-relay" && (
              <button
                type="button"
                onClick={onRetry}
                className="h-8 px-3 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[11.5px] font-bold transition"
              >
                Try again
              </button>
            )}
            {lines.length > 0 && onHandoff && (
              <button
                type="button"
                onClick={handoff}
                className="h-8 px-3 rounded-full border border-red-200 text-red-800 hover:bg-red-100 text-[11.5px] font-bold transition"
              >
                Send notes to chat
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The button's glyph — the house quill in white, drawn inline so the coin
 *  needs no badge chrome (the ring around it is the button itself). */
function QuillMarkGlyph() {
  return (
    <svg viewBox="0 0 64 64" className="w-7 h-7" fill="none" aria-hidden="true">
      <g transform="rotate(45 32 32)">
        <rect x="27.5" y="8" width="9" height="32" rx="4.5" fill="#fafafc" />
        <path
          d="M 27.5 40 L 36.5 40 L 36.5 44.5 C 36.5 47.5 35 50 32 52.5 C 29 50 27.5 47.5 27.5 44.5 Z"
          fill="#d4d4d8"
        />
        <circle cx="32" cy="45" r="1.8" fill="#10b981" />
      </g>
    </svg>
  );
}
