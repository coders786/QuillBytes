"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { RotateCcw } from "lucide-react";
import Mascot, { celLight, type MascotMood } from "@/components/chat/Mascot";
import { voiceAgent } from "@/lib/voice/engine";
import { micLevel, useVoiceState, voiceAmplitude, type VoicePhase } from "@/lib/voice/store";

/**
 * GoluCel — THE ONE TRAVELING CEL-SHADED MASCOT.
 *
 * USER MANDATE (v6): "He doesn't need to glide down [on his own] — he
 * should glide upon pressing of the mic button, and remain on the title
 * until the button is pressed and released — and glide down in 90hz and
 * 120 fps."
 *
 * So his HOME is the perch beside the SonarDocs title, and nothing moves
 * him but the teacher:
 *
 *   - On load he FALLS from above the viewport onto the perch — and he
 *     STAYS there. No timed glide-down, no idle wandering, no
 *     autonomous motion. The perch is where he lives.
 *   - THE MIC BUTTON (press + release — the composer's voice mark, the
 *     hands-free chip, or tapping the perched Golu himself) is the one
 *     trigger: he glides down an ARC to his post above the composer and
 *     the hands-free session lives around him.
 *   - When the session ends cleanly he glides back up to the perch. A
 *     voice error keeps him at the post — the error line must be
 *     readable.
 *
 * THE 90/120HZ CONTRACT: every move is transform-only on promoted
 * layers — Y rides the outer node, X and scale an inner node on a
 * different easing (a curve, not a diagonal) — compositor-driven, so
 * the flight rides the display's native refresh rate. The old
 * width/height size transition (a main-thread layout animation — the
 * jank) is now a transform scale with a bottom origin: he grows
 * upward, off the main thread, still butter on 90/120hz panels.
 *
 * The physical world still answers him, in 2D language: device tilt /
 * pointer sweep the LIGHT across the cel (lit zone, terminator, glint),
 * he leans toward it, and live DSP amplitude ripples the silhouette.
 *
 * Session flow unchanged: the resting Golu is the wake button; while
 * live he is pure presence (no accidental pokes — the composer's voice
 * mark ends the session).
 */

const GOLO_CEL_CSS = `
  @keyframes sd-golu-cel-fade-in {
    from { opacity: 0; transform: translateY(-6px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  .sd-golu-cel-wake { animation: sd-golu-cel-fade-in 300ms ease-out both; }

  /* THE PRESENCE BREATH — while parked he is never a statue: a slow
     compositor-only scale (1 -> 1.035) keeps him visibly alive on the
     perch. transform-only on its own node (composes with the flight
     transforms); switched off under prefers-reduced-motion. */
  @keyframes sd-golu-breath {
    0%, 100% { transform: scale(1); }
    50%      { transform: scale(1.035); }
  }
  .sd-golu-breath { animation: sd-golu-breath 3.4s ease-in-out infinite; transform-origin: center bottom; will-change: transform; }
  @media (prefers-reduced-motion: reduce) {
    .sd-golu-breath { animation: none; }
  }
`;

/* The device tilt + pointer, shared into the light driver. */
const lightInput = {
  hasTilt: false,
  gamma: 0,
  px: 0,
};

function onOrientation(e: DeviceOrientationEvent) {
  if (e.gamma == null) return;
  lightInput.hasTilt = true;
  lightInput.gamma = e.gamma;
}

/** One-time iOS gesture-gated permission — called inside the voice tap.
 *  The cel light tracking wakes with the voice. */
export async function requestTiltPermission(): Promise<void> {
  try {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    };
    if (DOE && typeof DOE.requestPermission === "function") {
      const res = await DOE.requestPermission();
      if (res === "granted") window.addEventListener("deviceorientation", onOrientation);
    } else if ("DeviceOrientationEvent" in window) {
      window.addEventListener("deviceorientation", onOrientation);
    }
  } catch {
    /* no tilt — pointer parallax still carries the light */
  }
}

/* THE EARS' VU METER — three bars driven by the mic's live level ref.
   Zero React renders per frame: one rAF sets transform on bar nodes, the
   compositor does the rest. The teacher SEES the mic hearing them — the
   "is it even listening" answer, always on screen. */
const MIC_BARS = [1, 0.72, 0.88];

function MicMeter({ active }: { active: boolean }) {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const base = micLevel.current;
      MIC_BARS.forEach((phase, i) => {
        const el = barRefs.current[i];
        if (!el) return;
        const wob = 0.62 + 0.38 * Math.abs(Math.sin(base * 14 + i * 1.9));
        const h = Math.max(0.18, Math.min(1, base * wob * 1.5 + 0.12));
        el.style.transform = `scaleY(${h.toFixed(3)})`;
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  if (!active) return null;
  return (
    <span className="flex items-end gap-[2px] h-3.5 w-6 shrink-0" aria-hidden="true">
      {MIC_BARS.map((_, i) => (
        <span
          key={i}
          ref={(el) => {
            barRefs.current[i] = el;
          }}
          className="w-[4px] h-full rounded-sm bg-emerald-500 origin-bottom"
          style={{ transform: "scaleY(0.18)" }}
        />
      ))}
    </span>
  );
}

/* VoicePhase → MascotMood. "hearing" (the teacher speaking right now)
   rides the listening cel: rings out, field lively. */
const PHASE_MOOD: Record<VoicePhase, MascotMood> = {
  off: "idle",
  starting: "thinking",
  listening: "listening",
  hearing: "listening",
  thinking: "thinking",
  talking: "talking",
};

/* THE PHASE LINE (rewritten for the mandate "it should point that it's
   connected and listen and just listen the word or not"): every state
   names itself in the teacher's own language, including the connected
   proof and the honest "I didn't catch a word" moments. */
const PHASE_LINE: Record<VoicePhase, string> = {
  off: "",
  // #60: names WHAT is actually happening on the first beat — the mic
  // permission ask (or the graph spin-up). Instant, honest, in-gesture.
  starting: "Mic khol raha hoon…",
  listening: "Mic chalu hai — Golu sun raha hai, bas bolein",
  hearing: "Sun raha hoon… khatam hone par main samajh lunga",
  thinking: "Aap ki baat likh raha hoon…",
  talking: "Golu bol raha hai — beech mein bol sakte hain",
};

/* THE FLIGHT PLAN — one state per move: duration plus per-axis easing.
   Y and X ride different curves so the path bends; the slight overshoot
   at the end of Y is the ink-drop landing. Transform-only, end to end. */
type Fly = {
  x: number;
  y: number;
  s: number;
  op: number;
  d: number;
  ey: string;
  ex: string;
};

const MOVES = {
  fall: { d: 950, ey: "cubic-bezier(0.42, 0.06, 0.30, 1.18)", ex: "cubic-bezier(0.55, 0.10, 0.35, 1.00)" },
  up: { d: 880, ey: "cubic-bezier(0.22, 0.80, 0.30, 1.10)", ex: "cubic-bezier(0.55, 0.08, 0.35, 1.00)" },
  down: { d: 760, ey: "cubic-bezier(0.50, 0.06, 0.36, 1.10)", ex: "cubic-bezier(0.30, 0.70, 0.30, 1.00)" },
  seat: { d: 260, ey: "cubic-bezier(0.30, 0.60, 0.30, 1.00)", ex: "cubic-bezier(0.30, 0.60, 0.30, 1.00)" },
} as const;

type MoveName = keyof typeof MOVES;

const REST_SIZE = 108;
const LIVE_SIZE = 176;
const GOLO_LIVE_SCALE = LIVE_SIZE / REST_SIZE;

/* SSR-safe layout effect: the journey snap must land before the first
   client paint (no one-frame flash of him at the composer). */
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export default function GoluCel({
  onWake,
  goluSeatRef,
}: {
  /** Tapping the resting Golu opens the hands-free session. */
  onWake: () => void;
  /** The reserved empty seat beside the SonarDocs title — his perch, his home. */
  goluSeatRef: RefObject<HTMLSpanElement | null>;
}) {
  const { phase, heard, error, notedSeq, reply, micLive, micDead, healing } = useVoiceState();
  const active = phase !== "off";
  const [mounted, setMounted] = useState(false);
  const [noted, setNoted] = useState(false);
  const leanRef = useRef<HTMLDivElement | null>(null);

  /* THE FLIGHT — a single state object drives both nodes. He starts
     invisible AT his post (the SSR paint) and the journey reveals him
     in the sky, so no flash of a parked Golu ever happens. */
  const [fly, setFly] = useState<Fly>({
    x: 0,
    y: 0,
    s: 1,
    op: 0,
    d: 0,
    ey: MOVES.down.ey,
    ex: MOVES.down.ex,
  });
  const flyRef = useRef(fly);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const spotRef = useRef<"home" | "seat">("home");
  const genRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  const put = useCallback((v: Partial<Fly>) => {
    flyRef.current = { ...flyRef.current, ...v };
    setFly(flyRef.current);
  }, []);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, ms));
  }, []);

  /* The resting post's center — measured live, with the current flight
     transform subtracted back out (getBoundingClientRect includes it). */
  const homeCenter = useCallback(() => {
    const el = rootRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: r.left + r.width / 2 - flyRef.current.x,
      y: r.top + r.height / 2 - flyRef.current.y,
    };
  }, []);

  /* The perch beside the SonarDocs title — the reserved empty seat.
     THE VIEWPORT GUARD: he never flies to a seat he cannot be SEEN on —
     if the seat is scrolled or pushed out of the visual viewport (the
     keyboard, a tiny window), the flight is refused and he stays exactly
     where he is. This is the anti-disappearing law. */
  const seatTarget = useCallback(() => {
    const a = goluSeatRef.current;
    if (!a) return null;
    const r = a.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (r.top < -4 || r.bottom > vh + 4 || r.left < -4 || r.right > vw + 4) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, s: r.width / REST_SIZE };
  }, [goluSeatRef]);

  const goHome = useCallback(
    (move: MoveName) => {
      genRef.current += 1;
      clearTimers();
      const m = MOVES[move];
      put({ x: 0, y: 0, s: 1, op: 1, d: m.d, ey: m.ey, ex: m.ex });
      spotRef.current = "home";
    },
    [clearTimers, put],
  );

  const goToSeat = useCallback(
    (move: MoveName) => {
      const home = homeCenter();
      const seat = seatTarget();
      if (!home || !seat) return false;
      genRef.current += 1;
      clearTimers();
      const m = MOVES[move];
      put({
        x: seat.x - home.x,
        y: seat.y - home.y,
        s: seat.s,
        op: 1,
        d: m.d,
        ey: m.ey,
        ex: m.ex,
      });
      spotRef.current = "seat";
      return true;
    },
    [clearTimers, homeCenter, put, seatTarget],
  );

  useEffect(() => setMounted(true), []);

  // THE NOTED WHISPER — a 1.6s non-interactive pill every time the silent
  // extractor quietly grows the document state. Zero-UI: no card, no
  // modal, no click — it appears and leaves on its own.
  useEffect(() => {
    if (!notedSeq) return;
    setNoted(true);
    const id = window.setTimeout(() => setNoted(false), 1600);
    return () => window.clearTimeout(id);
  }, [notedSeq]);

  /* THE JOURNEY IN — one-time: snap (pre-paint) to the sky above his
     perch, then FALL onto it — and stay. That is the whole entrance;
     nothing timers him off the perch ever again. Reduced motion: he
     simply stays home, visible, still. */
  const startedRef = useRef(false);
  useIsoLayoutEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      put({ op: 1 });
      return;
    }
    const home = homeCenter();
    const seat = seatTarget();
    if (!home || !seat) {
      put({ op: 1 });
      return;
    }
    const dx = seat.x - home.x;
    const dy = seat.y - home.y;
    // He is "at the perch" from the first frame — the snap and the fall
    // are just the arrival. Marking it here (not in the rAF) keeps the
    // mount-order race with the session effect impossible.
    spotRef.current = "seat";
    // 1) the sky above the perch — invisible, no transition.
    put({
      x: dx,
      y: dy - window.innerHeight * 0.62,
      s: seat.s,
      op: 0,
      d: 0,
      ey: MOVES.fall.ey,
      ex: MOVES.fall.ex,
    });
    const gen = ++genRef.current;
    // 2) two frames later, the fall onto the perch. No follow-up move.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (gen !== genRef.current) return;
        put({ x: dx, y: dy, s: seat.s, op: 1, d: MOVES.fall.d, ey: MOVES.fall.ey, ex: MOVES.fall.ex });
      }),
    );
  }, [homeCenter, put, seatTarget]);

  /* THE MIC GLIDE — the session effect. The mic button pressed and
     released (voice waking) is the ONLY thing that brings him down: an
     arc glide to his post above the composer. When the session ends
     cleanly he rides back up to the perch. A voice error keeps him at
     the post so the error line stays readable. */
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (active) {
      if (spotRef.current !== "home") goHome("down");
      return;
    }
    if (!error && spotRef.current !== "seat") goToSeat("up");
  }, [active, error, goHome, goToSeat]);

  /* Re-seat on layout shifts while parked at the perch (viewport rotate,
     keyboard, font settle) — a gentle 260ms glide to the fresh spot. */
  useEffect(() => {
    const onRe = () => {
      if (spotRef.current !== "seat") return;
      const home = homeCenter();
      const seat = seatTarget();
      if (!home || !seat) return;
      put({
        x: seat.x - home.x,
        y: seat.y - home.y,
        s: seat.s,
        d: MOVES.seat.d,
        ey: MOVES.seat.ey,
        ex: MOVES.seat.ex,
      });
    };
    window.addEventListener("resize", onRe);
    window.addEventListener("orientationchange", onRe);
    return () => {
      window.removeEventListener("resize", onRe);
      window.removeEventListener("orientationchange", onRe);
    };
  }, [homeCenter, put, seatTarget]);

  // Desktop pointer parallax — the light follows the cursor's side.
  useEffect(() => {
    if (!mounted) return;
    const onMove = (e: PointerEvent) => {
      lightInput.px = (e.clientX / window.innerWidth) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [mounted]);

  // THE LIGHT LOOP — one rAF drives celLight (read inside the mascot's
  // own loop) and the weightless lean. No React renders per frame.
  useEffect(() => {
    if (!mounted) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let rafId = 0;
    let cur = 0;
    const tick = () => {
      const tilt = lightInput.hasTilt ? lightInput.gamma / 40 : 0;
      const target = Math.max(-1, Math.min(1, tilt + lightInput.px * 0.55));
      cur += (target - cur) * 0.07;
      celLight.current = cur;
      if (leanRef.current) {
        leanRef.current.style.transform = `rotate(${(cur * 2.4).toFixed(2)}deg)`;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [mounted]);

  /* The mood: voice owns him live. He grows for the session via a
     transform scale (origin bottom — he grows upward into the sky),
     never via width/height — layout animations are the jank. */
  const mood: MascotMood = active ? PHASE_MOOD[phase] : "idle";

  return (
    <div
      ref={rootRef}
      className={`pointer-events-none absolute inset-x-0 z-30 ${
        active ? "bottom-[calc(100%+4px)]" : "bottom-[calc(100%-4px)]"
      }`}
      style={{
        /* THE LONG AXIS — Y rides the outer node (fall / rise / glide). */
        transform: `translate3d(0px, ${fly.y.toFixed(2)}px, 0)`,
        transition: fly.d
          ? `transform ${fly.d}ms ${fly.ey}, opacity ${Math.min(280, fly.d)}ms ease-out`
          : "none",
        opacity: fly.op,
        willChange: "transform, opacity",
      }}
      aria-live="polite"
    >
      <style>{GOLO_CEL_CSS}</style>

      {/* THE CROSS WING — X and scale ride an inner node on a different
          easing, so the flight draws an arc instead of a diagonal. */}
      <div
        className="flex w-full flex-col items-center"
        style={{
          transform: `translate3d(${fly.x.toFixed(2)}px, 0, 0) scale(${fly.s.toFixed(4)})`,
          transition: fly.d ? `transform ${fly.d}ms ${fly.ex}` : "none",
          willChange: "transform",
        }}
      >
        {/* THE FLOATING CEL — hand-inked Golu. The resting-to-live size
            breath is a transform scale (origin center bottom): zero
            layout work, compositor-smooth on 90/120hz panels. */}
        <div
          className="relative"
          style={{
            width: REST_SIZE,
            height: REST_SIZE,
            transformOrigin: "center bottom",
            transform: `scale(${active ? GOLO_LIVE_SCALE : 1})`,
            transition: "transform 560ms cubic-bezier(0.22,1,0.36,1)",
            willChange: "transform",
          }}
        >
          <div ref={leanRef} className="h-full w-full will-change-transform">
            {/* THE PRESENCE BREATH — only while parked and idle (not live,
                not mid-flight): the perch read-alive pulse. */}
            <div className={`h-full w-full ${!active ? "sd-golu-breath" : ""}`}>
              <Mascot state={mood} size={REST_SIZE} amplitudeRef={voiceAmplitude} label="Golu" />
            </div>
          </div>

          {/* The resting Golu is the wake button — the always-there door to
              hands-free, on the perch or at the post. While live he is
              pure presence (no accidental pokes; the composer's voice
              mark ends the session). */}
          {!active && (
            <button
              type="button"
              onClick={onWake}
              className="pointer-events-auto absolute inset-0 rounded-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
              title="Hands-free bolein — Golu sunta aur jawab deta hai"
              aria-label="Golu ke sath hands-free bolein"
            />
          )}
        </div>

        {/* THE ONE QUIET LINE — the CONNECTED proof (MIC LIVE + the ears'
            VU meter), then the phase, then the teacher's words as heard.
            The user mandate: the voice must SHOW that it is connected and
            whether a word is being heard — never a silent hope. #60: the
            badge lights only when the graph is truly ARMED (micLive) —
            during "starting" the phase line names the ask instead, so
            MIC LIVE is never a claim ahead of the truth. #61: the dead-mic
            STATE owns this space instead — red badge, the meter STAYS
            (the teacher can watch for life while fixing the device), the
            sticky line and the retry pill below. */}
        {active && !error && !micDead && (
          <>
            {micLive && (
              <span
                className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[10px] font-bold text-emerald-700 shadow-sm"
                role="status"
              >
                <span className="relative flex w-2 h-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex rounded-full w-2 h-2 bg-emerald-500" />
                </span>
                MIC LIVE
                <MicMeter active={active} />
              </span>
            )}
            <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-zinc-500 leading-tight max-w-[86vw] sm:max-w-sm">
              {/* #51: during "talking" the line shows what GOLU says — the
                  teacher's own words used to stay pinned through his whole
                  reply. #56/#62: the line shows Golu's actual WORDS (the
                  Live output transcription — his captions), not a static
                  phase label — even when the speakers fail, the teacher
                  still reads the answer instead of sitting in silence. */}
              {phase === "talking"
                ? reply
                  ? reply.length > 110
                    ? `${reply.slice(0, 110)}…`
                    : reply
                  : PHASE_LINE[phase]
                : heard && (phase === "hearing" || phase === "thinking")
                ? heard.length > 72
                  ? `${heard.slice(0, 72)}…`
                  : heard
                : PHASE_LINE[phase]}
            </p>
          </>
        )}

        {/* #61 THE DEAD-MIC STATE — the red badge says the ears are silent,
            the VU meter STAYS ON (speak and watch: no bars = the device is
            the problem, not the app), and the pill re-checks the mic in
            place. The sticky line itself lives in the error block below. */}
        {active && micDead && (
          <span
            className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200 px-2.5 py-1 text-[10px] font-bold text-red-600 shadow-sm"
            role="status"
          >
            <span className="relative flex w-2 h-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-60" />
              <span className="relative inline-flex rounded-full w-2 h-2 bg-red-500" />
            </span>
            MIC AWAAZ NAHI
            <MicMeter active={active} />
          </span>
        )}

        {error && (
          <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-red-600 leading-tight max-w-[86vw] sm:max-w-sm">
            {error}
          </p>
        )}

        {/* #61: the retry pill — 44px target, spinner while the re-check
            runs, as many attempts as the teacher wants. */}
        {active && micDead && (
          <button
            type="button"
            onClick={() => void voiceAgent.retryMic()}
            disabled={healing}
            className="pointer-events-auto mt-1 min-h-[44px] px-4 py-2 inline-flex items-center gap-2 rounded-full bg-red-600 text-white text-[12px] font-bold shadow-md hover:bg-red-700 active:scale-95 transition disabled:opacity-60"
            title="Mic dobara khol kar check karein"
            aria-label="Mic dobara check karein"
          >
            {healing ? (
              <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            {healing ? "Check kar raha hoon…" : "Mic dobara check karein"}
          </button>
        )}

        {/* THE NOTED WHISPER — the invisible auto-fill's only trace. */}
        {noted && (
          <span className="mt-1 px-2.5 py-1 rounded-full bg-zinc-900/85 text-white text-[10.5px] font-bold shadow-sm sd-golu-cel-wake">
            Note ho gaya
          </span>
        )}
      </div>
    </div>
  );
}
