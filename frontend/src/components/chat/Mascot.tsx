"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { JSX, MutableRefObject } from "react";

/**
 * Mascot — "Golu" (گولو), the SonarDocs blob pet.
 *
 * IDEATION / DESIGN NOTES (2024-11 redesign — replaces the owl "Ustaad"):
 * The owl read as a generic teacher-owl and, at avatar sizes, as an unrecognizable
 * "thing with glasses". Three concept directions were explored (ink-slime blob,
 * white nub-eared blob, water-drop companion) against 16 gathered reference
 * mascots (slime pets, blob characters, 3D pet renders). The winner fuses:
 *   - the INK-SLIME silhouette: one chubby zinc-900 blob — monochrome-native,
 *     unmistakable at 22px (big white eyes on dark ink), and it reads as a
 *     "pet" rather than an animal or a teacher;
 *   - pet cues from the references: two tiny ball nub-ears on top (the #1
 *     silhouette cue that turns "a puddle" into "a creature"), stub feet,
 *     warm amber blush cheeks (the app's single permitted accent), and huge
 *     glossy eyes with double glints;
 *   - BLOB PHYSICS: the signature jelly wobble (squash -> stretch -> settle)
 *     replays on every mood change, idle is a breathing squish (blobs breathe,
 *     they don't bob), listening stretches up, thinking squishes down.
 * Named "Golu" — the classic South-Asian pet name, literally "the round one";
 * instantly familiar to the Urdu-first audience and honest about the shape.
 *
 * One self-contained inline-SVG character that must read everywhere from a
 * 22px chat avatar to a 168px voice-mode face. Monochrome zinc palette with
 * a single amber-500 accent (the blush).
 *
 * Moods:
 *  - idle      breathing squish + randomized blinking
 *  - listening stretch up + wide eyes + two expanding zinc pulse rings
 *  - thinking  squish down + eyes glance up-left + trailing thought dots
 *  - talking   white mouth driven by live audio amplitude via rAF
 *              (ref.setAttribute only — zero React re-renders per frame),
 *              with a gentle sine fallback when the mic is silent.
 *
 * All animation CSS lives in the embedded <style> tag below (class names
 * are prefixed "sd-mascot-"); no global CSS, no Tailwind inside the SVG.
 */

export type MascotMood = "idle" | "listening" | "thinking" | "talking";

/* Zinc monochrome ramp + the single permitted amber accent. */
const ZINC_200 = "#e4e4e7";
const ZINC_400 = "#a1a1aa";
const ZINC_700 = "#3f3f46";
const ZINC_800 = "#27272a";
const ZINC_900 = "#18181b";
const AMBER_500 = "#f59e0b";
const WHITE = "#ffffff";

const MASCOT_CSS = `
  /* idle: breathing squish — blobs breathe, they don't bob */
  @keyframes sd-mascot-breathe {
    0%, 100% { transform: scale(1, 1); }
    50% { transform: scale(1.015, 0.985); }
  }
  .sd-mascot-breathe { animation: sd-mascot-breathe 3.6s ease-in-out infinite; }

  /* the signature jelly wobble — replays on every mood change (keyed remount) */
  @keyframes sd-mascot-wobble {
    0% { transform: scale(1, 1); }
    22% { transform: scale(1.055, 0.94); }
    48% { transform: scale(0.955, 1.05); }
    72% { transform: scale(1.02, 0.985); }
    100% { transform: scale(1, 1); }
  }
  .sd-mascot-wobble {
    transform-box: view-box;
    transform-origin: 60px 62px;
    animation: sd-mascot-wobble 0.55s ease-out both;
  }

  /* listening: expanding pulse rings (staggered phases) */
  @keyframes sd-mascot-ring {
    0% { transform: scale(0.86); opacity: 0.55; }
    100% { transform: scale(1.18); opacity: 0; }
  }
  .sd-mascot-ring {
    transform-box: fill-box;
    transform-origin: center;
    opacity: 0.4; /* reduced-motion rest state */
    animation: sd-mascot-ring 1.9s ease-out infinite;
  }
  .sd-mascot-ring-2 { animation-delay: -0.95s; }

  /* thinking: thought dots pulsing in sequence */
  @keyframes sd-mascot-dot {
    0%, 100% { transform: scale(0.72); opacity: 0.35; }
    50% { transform: scale(1.16); opacity: 1; }
  }
  .sd-mascot-dot {
    transform-box: fill-box;
    transform-origin: center;
    animation: sd-mascot-dot 1.4s ease-in-out infinite;
  }
  .sd-mascot-dot-1 { animation-delay: -0.44s; }
  .sd-mascot-dot-2 { animation-delay: -0.22s; }
  .sd-mascot-dot-3 { animation-delay: 0s; }

  /* blinking: squash each eye to a white sliver, then reopen */
  .sd-mascot-lid {
    transform-box: fill-box;
    transform-origin: center;
    transition: transform 70ms ease-out;
  }

  /* listening: eyes slightly wider */
  .sd-mascot-eye {
    transform-box: fill-box;
    transform-origin: center;
    transition: transform 220ms ease;
  }
  .sd-mascot-eye-wide { transform: scale(1.07); }

  /* thinking: pupils glance up-and-left */
  .sd-mascot-pupil { transition: transform 240ms ease; }
  .sd-mascot-pupil-look { transform: translate(-2.6px, -3.4px); }

  /* posture per mood (stretches up while listening, squishes down thinking) */
  .sd-mascot-posture {
    transform-box: view-box;
    transform-origin: 60px 96px;
    transition: transform 320ms ease;
  }
  .sd-mascot-posture-listening { transform: scale(0.975, 1.04); }
  .sd-mascot-posture-thinking { transform: scale(1.03, 0.965); }

  @media (prefers-reduced-motion: reduce) {
    .sd-mascot-breathe,
    .sd-mascot-wobble,
    .sd-mascot-ring,
    .sd-mascot-dot { animation: none; }
  }
`;

export default function Mascot({
  state,
  size = 96,
  amplitudeRef,
  className,
  label,
}: {
  state: MascotMood;
  /** Rendered size in px (square). */
  size?: number;
  /** 0..1 live audio amplitude while state === "talking". */
  amplitudeRef?: MutableRefObject<number>;
  className?: string;
  /** sr-only description; the SVG itself is aria-hidden. */
  label?: string;
}): JSX.Element {
  const [blinking, setBlinking] = useState(false);
  const mouthRef = useRef<SVGEllipseElement | null>(null);
  /* Unique gradient/filter ids so multiple mascots can coexist in one document. */
  const uid = useId().replace(/:/g, "");
  const bodyGradId = `sd-golu-body-${uid}`;
  const blushBlurId = `sd-golu-blush-${uid}`;

  /* Blinking — runs in every mood. Cadence is re-rolled each cycle so it
     never ticks like a metronome; each blink holds ~130ms. Two state flips
     per few seconds: far below any re-render concern. */
  useEffect(() => {
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    let nextTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const scheduleBlink = () => {
      if (cancelled) return;
      const delay = 2400 + Math.random() * 2800; // 2.4s - 5.2s
      nextTimer = setTimeout(() => {
        if (cancelled) return;
        setBlinking(true);
        closeTimer = setTimeout(() => {
          if (cancelled) return;
          setBlinking(false);
          scheduleBlink();
        }, 130);
      }, delay);
    };

    scheduleBlink();
    return () => {
      cancelled = true;
      if (closeTimer) clearTimeout(closeTimer);
      if (nextTimer) clearTimeout(nextTimer);
    };
  }, []);

  /* Talking (lipsync). The white mouth's `ry` AND `rx` are driven imperatively
     via ref.setAttribute inside a rAF loop — zero React re-renders per frame.
     ry target = 1.5 + amplitude * 7 (clamped), rx opens a little with it;
     lerped by 0.35 per frame. If the amplitude ref is missing or silent for
     >500ms, fall back to a gentle ~2.2Hz sine so Golu never looks dead
     mid-sentence. */
  useEffect(() => {
    if (state !== "talking") return;
    const mouth = mouthRef.current;
    if (!mouth) return;

    let rafId = 0;
    let ry = 1.8;
    let rx = 7;
    let lastVoicedAt = performance.now();
    const SINE_OMEGA = 2 * Math.PI * 2.2; // rad/s -> ~2.2 Hz

    const tick = (now: number) => {
      const raw = amplitudeRef ? amplitudeRef.current : 0;
      const amp = raw < 0 ? 0 : raw > 1 ? 1 : raw;

      let targetRy: number;
      let targetRx: number;
      if (amp > 0.02) {
        lastVoicedAt = now;
        targetRy = 1.5 + amp * 7; // 1.5 .. 8.5
        targetRx = 6.5 + amp * 2.2; // 6.5 .. 8.7
      } else if (now - lastVoicedAt > 500) {
        const s = Math.sin((now / 1000) * SINE_OMEGA);
        targetRy = 4.2 + s * 2.1; // 2.1 .. 6.3
        targetRx = 7.2 + s * 0.8;
      } else {
        targetRy = 1.8; // brief pause: nearly closed
        targetRx = 7;
      }

      ry += (targetRy - ry) * 0.35; // smoothing lerp
      rx += (targetRx - rx) * 0.35;
      mouth.setAttribute("ry", ry.toFixed(2));
      mouth.setAttribute("rx", rx.toFixed(2));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      mouth.setAttribute("ry", "1.8"); // rest: the little settled mouth
      mouth.setAttribute("rx", "7");
    };
  }, [state, amplitudeRef]);

  const renderEye = (cx: number) => (
    <g
      key={cx}
      className={`sd-mascot-eye${state === "listening" ? " sd-mascot-eye-wide" : ""}`}
    >
      <g
        className="sd-mascot-lid"
        style={{ transform: blinking ? "scaleY(0.08)" : "scaleY(1)" }}
      >
        <ellipse cx={cx} cy={53} rx={11.5} ry={13} fill={WHITE} />
        <g
          className={`sd-mascot-pupil${state === "thinking" ? " sd-mascot-pupil-look" : ""}`}
        >
          <circle cx={cx} cy={55.5} r={6} fill={ZINC_900} />
          {/* double glint — the glossy, alive sparkle */}
          <circle cx={cx - 1.9} cy={53.3} r={2.2} fill={WHITE} />
          <circle cx={cx + 2.4} cy={58.6} r={1.1} fill={WHITE} opacity={0.75} />
        </g>
      </g>
    </g>
  );

  return (
    <div
      className={className}
      style={{ width: size, height: size, display: "inline-block" }}
    >
      <svg
        viewBox="0 0 120 120"
        width={size}
        height={size}
        aria-hidden="true"
        focusable="false"
      >
        <style>{MASCOT_CSS}</style>
        <defs>
          <radialGradient id={bodyGradId} cx="0.38" cy="0.26" r="0.9">
            <stop offset="0" stopColor={ZINC_700} />
            <stop offset="0.55" stopColor={ZINC_800} />
            <stop offset="1" stopColor={ZINC_900} />
          </radialGradient>
          <filter id={blushBlurId} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="1.4" />
          </filter>
        </defs>

        {/* soft ground shadow */}
        <ellipse cx={60} cy={105.5} rx={21} ry={3.2} fill={ZINC_200} opacity={0.55} />

        {/* listening: pulse rings behind the blob */}
        {state === "listening" && (
          <g fill="none" stroke={ZINC_400} strokeWidth={2.5}>
            <circle className="sd-mascot-ring" cx={60} cy={62} r={46} />
            <circle className="sd-mascot-ring sd-mascot-ring-2" cx={60} cy={62} r={46} />
          </g>
        )}

        {/* the jelly wobble replays on every mood change (keyed remount) */}
        <g key={state} className="sd-mascot-wobble">
          {/* idle: the breathing squish (applied to the whole character) */}
          <g className={state === "idle" ? "sd-mascot-breathe" : undefined}>
            <g
              className={`sd-mascot-posture${
                state === "listening"
                  ? " sd-mascot-posture-listening"
                  : state === "thinking"
                  ? " sd-mascot-posture-thinking"
                  : ""
              }`}
            >
              {/* nub ears (silhouette bumps — drawn behind the body) */}
              <circle cx={44} cy={21.5} r={6.4} fill={ZINC_800} />
              <circle cx={76} cy={21.5} r={6.4} fill={ZINC_800} />

              {/* stub feet (peek below the settled body) */}
              <ellipse cx={46.5} cy={100} rx={8} ry={4.2} fill={ZINC_900} />
              <ellipse cx={73.5} cy={100} rx={8} ry={4.2} fill={ZINC_900} />

              {/* the blob body — one chubby organic drop of ink */}
              <path
                d="M 60 19 C 77 19, 93.5 31.5, 96.5 50 C 99.5 68, 95 84.5, 82 93.5 C 73.5 99.2, 66 100.5, 60 100.5 C 54 100.5, 46.5 99.2, 38 93.5 C 25 84.5, 20.5 68, 23.5 50 C 26.5 31.5, 43 19, 60 19 Z"
                fill={`url(#${bodyGradId})`}
              />

              {/* glossy specular highlights — the slime sheen */}
              <ellipse
                cx={41.5}
                cy={30.5}
                rx={9}
                ry={4.6}
                fill={WHITE}
                opacity={0.16}
                transform="rotate(-24 41.5 30.5)"
              />
              <circle cx={36} cy={27.5} r={1.8} fill={WHITE} opacity={0.3} />

              {/* warm amber blush — the single permitted color accent */}
              <g filter={`url(#${blushBlurId})`} fill={AMBER_500} opacity={0.5}>
                <ellipse cx={31.5} cy={65} rx={6} ry={3.8} />
                <ellipse cx={88.5} cy={65} rx={6} ry={3.8} />
              </g>

              {/* big glossy eyes */}
              {[46, 74].map(renderEye)}

              {/* talking mouth — ry/rx driven by the rAF loop above */}
              <ellipse ref={mouthRef} cx={60} cy={75} rx={7} ry={1.8} fill={WHITE} />

              {/* thinking: thought-bubble dots trailing up-right */}
              {state === "thinking" && (
                <g fill={ZINC_400}>
                  <circle className="sd-mascot-dot sd-mascot-dot-1" cx={97} cy={24.5} r={2.2} />
                  <circle className="sd-mascot-dot sd-mascot-dot-2" cx={104} cy={16.5} r={2.8} />
                  <circle className="sd-mascot-dot sd-mascot-dot-3" cx={111} cy={9} r={3.4} />
                </g>
              )}
            </g>
          </g>
        </g>
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}
