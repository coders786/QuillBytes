"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import Mascot, { celLight, type MascotMood } from "@/components/chat/Mascot";
import { useVoiceState, voiceAmplitude, type VoicePhase } from "@/lib/voice/store";

/**
 * GoluCel — THE ONE TRAVELING CEL-SHADED MASCOT.
 *
 * USER MANDATE (v5): "Golu should not live near the prompt bar all the
 * time — he should travel from the above and near the SonarDocs to above
 * the prompt bar. The mascot should also not be ON the SonarDocs title,
 * because logically there is only one Golu — he travels and has a
 * presence."
 *
 * So there is exactly ONE Golu on any screen, and he is never a stamp:
 *
 *   - On load he FALLS from above the viewport onto his perch beside the
 *     SonarDocs title — his old seat, kept as a reserved empty slot so
 *     the title never shifts.
 *   - He dwells there a moment, then glides down an ARC to his post
 *     above the prompt bar (the wake door).
 *   - While the teacher is away from him (idle), he now and then hops
 *     back up to the title perch to keep watch, then returns.
 *   - The moment the app needs him — voice wakes, a turn is sending, a
 *     line is typed — he rushes home at once. While a turn works he
 *     hangs at his post, thinking.
 *
 * All travel is transform-only (compositor-driven: native refresh rate
 * on 60/90/120hz alike). Y rides the outer node, X and scale ride an
 * inner node on a DIFFERENT easing, so the flight draws a curve instead
 * of a diagonal; every landing overshoots a touch and settles — an ink
 * drop touching down. prefers-reduced-motion keeps him home, still.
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
  @keyframes sd-golu-cel-drop {
    0%   { transform: translateY(-32vh) scale(0.92); opacity: 0; }
    22%  { opacity: 1; }
    78%  { transform: translateY(4px) scale(1.05); opacity: 1; }
    100% { transform: translateY(0) scale(1); opacity: 1; }
  }
  @keyframes sd-golu-cel-fade-in {
    from { opacity: 0; transform: translateY(-6px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  .sd-golu-cel-drop { animation: sd-golu-cel-drop 760ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  .sd-golu-cel-wake { animation: sd-golu-cel-fade-in 300ms ease-out both; }
  @media (prefers-reduced-motion: reduce) {
    .sd-golu-cel-drop { animation: sd-golu-cel-fade-in 220ms ease-out both; }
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

const PHASE_LINE: Record<VoicePhase, string> = {
  off: "",
  starting: "Waking Golu…",
  listening: "Golu is listening — just talk",
  hearing: "…",
  thinking: "Thinking…",
  talking: "Golu is speaking — barge in any time",
};

/* THE FLIGHT PLAN — one state per move: duration plus per-axis easing.
   Y and X ride different curves so the path bends; the slight overshoot
   at the end of Y is the ink-drop landing. */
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
  down: { d: 800, ey: "cubic-bezier(0.50, 0.06, 0.42, 1.12)", ex: "cubic-bezier(0.28, 0.75, 0.35, 1.00)" },
  rush: { d: 600, ey: "cubic-bezier(0.45, 0.00, 0.28, 1.04)", ex: "cubic-bezier(0.30, 0.60, 0.30, 1.00)" },
  seat: { d: 260, ey: "cubic-bezier(0.30, 0.60, 0.30, 1.00)", ex: "cubic-bezier(0.30, 0.60, 0.30, 1.00)" },
} as const;

type MoveName = keyof typeof MOVES;

const REST_SIZE = 108;

/* SSR-safe layout effect: the journey snap must land before the first
   client paint (no one-frame flash of him at the composer). */
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/* How long he dwells on the title perch before gliding home. */
const SEAT_DWELL_MS = 2400;
/* How often the idle wanderer hops back up (26–40s). */
const WANDER_EVERY_MS = 26000 + Math.random() * 14000;

export default function GoluCel({
  onWake,
  goluSeatRef,
  busy,
  summoned,
}: {
  /** Tapping the resting Golu opens the hands-free session. */
  onWake: () => void;
  /** The reserved empty seat beside the SonarDocs title — his perch. */
  goluSeatRef: RefObject<HTMLSpanElement | null>;
  /** A turn is working — Golu hangs at his post above the composer, thinking. */
  busy: boolean;
  /** The teacher typed — he comes home at once. */
  summoned: boolean;
}) {
  const { phase, heard, error, notedSeq } = useVoiceState();
  const active = phase !== "off";
  const [mounted, setMounted] = useState(false);
  const [entrance, setEntrance] = useState(false);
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
    ey: MOVES.rush.ey,
    ex: MOVES.rush.ex,
  });
  const flyRef = useRef(fly);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const spotRef = useRef<"home" | "seat">("home");
  const genRef = useRef(0);
  const timersRef = useRef<number[]>([]);
  const [visitTick, setVisitTick] = useState(0);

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

  /* The perch beside the SonarDocs title — the reserved empty seat. */
  const seatTarget = useCallback(() => {
    const a = goluSeatRef.current;
    if (!a) return null;
    const r = a.getBoundingClientRect();
    if (!r.width && !r.height) return null;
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

  /* THE IDLE WANDER — hop up to the title perch, keep watch a moment,
     glide back down, then re-arm the schedule. */
  const visit = useCallback(() => {
    if (!goToSeat("up")) return;
    const gen = genRef.current;
    later(() => {
      if (gen !== genRef.current) return;
      goHome("down");
      setVisitTick((t) => t + 1);
    }, MOVES.up.d + SEAT_DWELL_MS);
  }, [goHome, goToSeat, later]);

  useEffect(() => setMounted(true), []);

  // THE ENTRANCE — when the session opens he drops in, slightly enlarged.
  useEffect(() => {
    if (active) setEntrance(true);
  }, [active]);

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
     seat, then fall onto it, dwell beside the title, and glide down an
     arc to his post above the composer. Reduced motion: he simply stays
     home, visible, still. */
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
    // 1) the sky above the seat — invisible, no transition.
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
    // 2) two frames later, the fall onto the seat.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (gen !== genRef.current) return;
        put({ x: dx, y: dy, s: seat.s, op: 1, d: MOVES.fall.d, ey: MOVES.fall.ey, ex: MOVES.fall.ex });
        spotRef.current = "seat";
        // 3) dwell beside the SonarDocs title, then glide home.
        later(() => {
          if (gen !== genRef.current) return;
          goHome("down");
        }, MOVES.fall.d + SEAT_DWELL_MS);
      }),
    );
  }, [goHome, homeCenter, later, put, seatTarget]);

  /* THE SUMMONS + THE WANDER SCHEDULE — when the app needs him (voice,
     a working turn, a typed line) he rushes home; while idle he now and
     then travels back up to the title perch to keep watch. */
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (active || busy || summoned) {
      if (spotRef.current !== "home") goHome("rush");
      return;
    }
    const gen = genRef.current;
    const id = window.setTimeout(() => {
      if (gen !== genRef.current) return;
      if (document.hidden) return;
      visit();
    }, WANDER_EVERY_MS);
    return () => window.clearTimeout(id);
  }, [active, busy, summoned, visitTick, goHome, visit]);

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

  /* The mood: voice owns him live; a working turn gets his thinking
     face (the old header cue moved into the one traveling Golu). */
  const mood: MascotMood = active ? PHASE_MOOD[phase] : busy ? "thinking" : "idle";
  const size = active ? 176 : 108;

  return (
    <div
      ref={rootRef}
      className={`pointer-events-none absolute inset-x-0 z-30 ${
        active ? "bottom-[calc(100%+4px)]" : "bottom-[calc(100%-4px)]"
      }`}
      style={{
        /* THE LONG AXIS — Y rides the outer node (fall / rise / drop). */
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
        {/* THE FLOATING CEL — hand-inked Golu; only the CSS size breathes
            between resting and live. */}
        <div
          className={`${entrance ? "sd-golu-cel-drop" : ""} relative`}
          style={{
            width: size,
            height: size,
            transition:
              "width 560ms cubic-bezier(0.22,1,0.36,1), height 560ms cubic-bezier(0.22,1,0.36,1)",
          }}
          onAnimationEnd={() => setEntrance(false)}
        >
          <div ref={leanRef} className="h-full w-full will-change-transform">
            <Mascot state={mood} size={size} amplitudeRef={voiceAmplitude} label="Golu" />
          </div>

          {/* The resting Golu is the wake button — the always-there door to
              hands-free, wherever he is parked or perched. While live he is
              pure presence (no accidental pokes; the composer's voice mark
              ends the session). */}
          {!active && (
            <button
              type="button"
              onClick={onWake}
              className="pointer-events-auto absolute inset-0 rounded-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
              title="Speak hands-free — Golu listens and talks back"
              aria-label="Speak hands-free with Golu"
            />
          )}
        </div>

        {/* THE ONE QUIET LINE — phase, then the teacher's words as heard. */}
        {active && !error && (
          <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-zinc-500 leading-tight max-w-[86vw] sm:max-w-sm">
            {heard && (phase === "hearing" || phase === "thinking" || phase === "talking")
              ? heard.length > 72
                ? `${heard.slice(0, 72)}…`
                : heard
              : PHASE_LINE[phase]}
          </p>
        )}

        {error && (
          <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-red-600 leading-tight max-w-[86vw] sm:max-w-sm">
            {error}
          </p>
        )}

        {/* THE NOTED WHISPER — the invisible auto-fill's only trace. */}
        {noted && (
          <span className="mt-1 px-2.5 py-1 rounded-full bg-zinc-900/85 text-white text-[10.5px] font-bold shadow-sm sd-golu-cel-wake">
            Noted quietly
          </span>
        )}
      </div>
    </div>
  );
}
