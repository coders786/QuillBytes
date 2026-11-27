"use client";

/**
 * useCameraGuidance — live "AR-ish" capture coaching for photographing exam papers.
 *
 * Samples the camera ~4 fps (setInterval, NOT rAF) while `active` and the video
 * has data. Every tick draws the frame once onto a ~160px-wide offscreen canvas,
 * reads the ImageData ONCE, and derives all four checks from that single buffer:
 *
 *   LIGHT  — mean grayscale luma in a healthy band (not too dark, not blown out)
 *   SHARP  — Laplacian variance (hand-shake / out-of-focus detector)
 *   FITS   — the bright sheet's bounding box covers a sane share of the frame
 *   LEVEL  — phone held flat overhead (sensors) or paper not skewed (mask slope)
 *
 * No external dependencies. Pure analysis — rendering lives in CameraOverlay.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";

// ---------------------------------------------------------------------------
// Tunable thresholds — one line of intent each.
// ---------------------------------------------------------------------------

/** LIGHT: mean grayscale luma must sit in [70, 215]; below is a dark room, above is glare. */
const LIGHT_MIN = 70;
const LIGHT_MAX = 215;
/** SHARP: Laplacian variance on the 160px buffer must reach 120; below reads as blur/shake. */
const SHARP_MIN = 120;
/** FITS: the paper's bounding box must cover [35%, 97%] of the frame area. */
const COVERAGE_MIN = 0.35;
const COVERAGE_MAX = 0.97;
/** Binarize margin: a pixel counts as "paper" when its luma exceeds the frame mean by 35. */
const BRIGHT_MARGIN = 35;
/** FITS/LEVEL ignore the outer 5% border on every side (desk edges, fingers, glare). */
const EDGE_IGNORE = 0.05;
/** LEVEL (sensor path): |gamma| and |beta| within 6° of flat counts as level. */
const LEVEL_MAX_DEG = 6;
/** LEVEL (fallback path): horizontal skew of the paper mask must be ≤ 8°. */
const SKEW_MAX_DEG = 8;
/** Sampling rate: one analysis tick every 250 ms (~4 fps). */
const SAMPLE_MS = 250;
/** Analysis buffer width in px (height keeps the video's aspect ratio). */
const BUFFER_W = 160;

// ---------------------------------------------------------------------------
// Public contract
// ---------------------------------------------------------------------------

export interface GuidanceChecks {
  level: boolean;
  light: boolean;
  fits: boolean;
  sharp: boolean;
}

export interface UseCameraGuidance {
  checks: GuidanceChecks;
  /** How many of the 4 checks currently pass (0–4). */
  score: number;
  /** One short hint per FAILING check (empty while a check passes). */
  hints: Partial<Record<keyof GuidanceChecks, string>>;
}

const HINT_LEVEL = "Straighten the phone";
const HINT_DARK = "Too dark — find more light";
const HINT_BRIGHT = "Too bright — avoid direct light";
const HINT_BLURRY = "Hold still — photo looks blurry";
const HINT_CLOSER = "Move closer — fill the frame";
const HINT_FARTHER = "Too close — back up a little";

/**
 * iOS 13+ gates DeviceOrientationEvent behind an explicit, user-gesture-driven
 * permission prompt. Call this when the camera overlay opens (a tap), then the
 * level check can use real sensors. Returns true when permission was granted or
 * is simply not needed (desktop / Android / already granted).
 */
export async function requestOrientationPermission(): Promise<boolean> {
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") {
    return true;
  }
  try {
    const gated = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    if (typeof gated.requestPermission === "function") {
      return (await gated.requestPermission()) === "granted";
    }
    return true;
  } catch {
    return false;
  }
}

type Hints = Partial<Record<keyof GuidanceChecks, string>>;

interface GuidanceState {
  checks: GuidanceChecks;
  hints: Hints;
}

const INITIAL_STATE: GuidanceState = {
  checks: { level: false, light: false, fits: false, sharp: false },
  hints: {},
};

export function useCameraGuidance(
  videoRef: RefObject<HTMLVideoElement | null>,
  active: boolean,
): UseCameraGuidance {
  const [state, setState] = useState<GuidanceState>(INITIAL_STATE);

  /** Latest real device-orientation sample (null until a usable event arrives). */
  const orientationRef = useRef<{ gamma: number; beta: number } | null>(null);
  /** Offscreen analysis surface, recreated only when the video aspect changes. */
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const canvasSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  /**
   * Strict-mode mount token: bumped on every effect start AND cleanup, so a
   * stale interval from a double-mounted instance can never touch state.
   */
  const tokenRef = useRef(0);
  /** Serialized last emission — skip setState when nothing changed (steady camera → 0 re-renders). */
  const emittedRef = useRef("");

  useEffect(() => {
    if (!active) return;

    const token = ++tokenRef.current;

    const onOrientation = (ev: DeviceOrientationEvent) => {
      // Desktop Chrome fires a single event with null angles — that is "no sensor".
      if (ev.gamma === null || ev.beta === null) return;
      orientationRef.current = { gamma: ev.gamma, beta: ev.beta };
    };
    window.addEventListener("deviceorientation", onOrientation);

    const tick = () => {
      if (tokenRef.current !== token) return; // stale tick from a previous mount

      const video = videoRef.current;
      if (
        !video ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        video.videoWidth === 0 ||
        video.videoHeight === 0
      ) {
        return; // camera not warm yet — keep the last guidance on screen
      }

      // -- offscreen buffer at ~160px wide, aspect preserved ------------------
      const w = BUFFER_W;
      const h = Math.max(1, Math.round((BUFFER_W * video.videoHeight) / video.videoWidth));
      let ctx = ctxRef.current;
      if (!canvasRef.current || !ctx || canvasSizeRef.current.w !== w || canvasSizeRef.current.h !== h) {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        canvasRef.current = canvas;
        ctxRef.current = context;
        canvasSizeRef.current = { w, h };
        if (!context) return;
        ctx = context;
      }

      ctx.drawImage(video, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data; // ONE read per tick

      // -- shared grayscale buffer (Rec.601 luma — plenty for paper vs desk) --
      const gray = new Float32Array(w * h);
      let sum = 0;
      for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
        const g = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        gray[i] = g;
        sum += g;
      }
      const mean = sum / gray.length;

      // -- LIGHT ---------------------------------------------------------------
      const light = mean >= LIGHT_MIN && mean <= LIGHT_MAX;

      // -- SHARP: variance of the 3×3 Laplacian response ------------------------
      let lapSum = 0;
      let lapSqSum = 0;
      let lapCount = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          const l = gray[i - w] + gray[i + w] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
          lapSum += l;
          lapSqSum += l * l;
          lapCount++;
        }
      }
      const lapMean = lapSum / lapCount;
      const lapVariance = lapSqSum / lapCount - lapMean * lapMean;
      const sharp = lapVariance >= SHARP_MIN;

      // -- FITS: bounding box of bright "paper" pixels inside the central band --
      const brightThreshold = mean + BRIGHT_MARGIN;
      const xMin = Math.floor(w * EDGE_IGNORE);
      const xMax = Math.ceil(w * (1 - EDGE_IGNORE)) - 1;
      const yMin = Math.floor(h * EDGE_IGNORE);
      const yMax = Math.ceil(h * (1 - EDGE_IGNORE)) - 1;

      let bbX0 = -1;
      let bbY0 = -1;
      let bbX1 = -1;
      let bbY1 = -1;
      for (let y = yMin; y <= yMax; y++) {
        const row = y * w;
        for (let x = xMin; x <= xMax; x++) {
          if (gray[row + x] > brightThreshold) {
            if (bbX0 === -1) {
              bbX0 = x;
              bbY0 = y;
              bbX1 = x;
              bbY1 = y;
            } else {
              if (x < bbX0) bbX0 = x;
              if (y < bbY0) bbY0 = y;
              if (x > bbX1) bbX1 = x;
              if (y > bbY1) bbY1 = y;
            }
          }
        }
      }
      const hasPaper = bbX0 !== -1;
      const coverage = hasPaper
        ? ((bbX1 - bbX0 + 1) * (bbY1 - bbY0 + 1)) / (w * h)
        : 0;
      const fits = coverage >= COVERAGE_MIN && coverage <= COVERAGE_MAX;

      // -- LEVEL ----------------------------------------------------------------
      // Primary path — phone sensors.
      // ASSUMPTION: the paper lies flat on a desk and the teacher holds the
      // phone overhead, roughly parallel to the ground. That hold reads
      // gamma ≈ 0 / beta ≈ 0, so both within ±6° counts as level. A paper taped
      // to a wall or a tilted copy stand will read "unlevel" — accepted
      // trade-off for v1.
      const orientation = orientationRef.current;
      let level: boolean;
      if (orientation) {
        level =
          Math.abs(orientation.gamma) <= LEVEL_MAX_DEG &&
          Math.abs(orientation.beta) <= LEVEL_MAX_DEG;
      } else {
        // Fallback (no sensor data — desktops, denied iOS permission): estimate
        // horizontal skew from the bright mask itself. Compare the y-centroid
        // of paper pixels in the left third vs the right third of the bbox;
        // the slope between them must stay ≤ 8°.
        level = false;
        if (hasPaper) {
          const bbW = bbX1 - bbX0 + 1;
          const third = Math.max(1, Math.floor(bbW / 3));
          let leftSum = 0;
          let leftCount = 0;
          let rightSum = 0;
          let rightCount = 0;
          for (let y = bbY0; y <= bbY1; y++) {
            const row = y * w;
            for (let x = bbX0; x <= bbX1; x++) {
              if (gray[row + x] > brightThreshold) {
                if (x < bbX0 + third) {
                  leftSum += y;
                  leftCount++;
                } else if (x > bbX1 - third) {
                  rightSum += y;
                  rightCount++;
                }
              }
            }
          }
          const dx = bbW - third; // distance between the two thirds' centers
          if (leftCount > 0 && rightCount > 0 && dx >= 1) {
            const slope = (rightSum / rightCount - leftSum / leftCount) / dx;
            const angleDeg = Math.abs(Math.atan(slope) * (180 / Math.PI));
            level = angleDeg <= SKEW_MAX_DEG;
          }
        }
      }

      // -- assemble + emit only on change ---------------------------------------
      const checks: GuidanceChecks = { level, light, fits, sharp };
      const hints: Hints = {};
      if (!level) hints.level = HINT_LEVEL;
      if (mean < LIGHT_MIN) hints.light = HINT_DARK;
      else if (mean > LIGHT_MAX) hints.light = HINT_BRIGHT;
      if (coverage < COVERAGE_MIN) hints.fits = HINT_CLOSER;
      else if (coverage > COVERAGE_MAX) hints.fits = HINT_FARTHER;
      if (!sharp) hints.sharp = HINT_BLURRY;

      const key = `${level}|${light}|${fits}|${sharp}|${hints.level ?? ""}|${
        hints.light ?? ""
      }|${hints.fits ?? ""}|${hints.sharp ?? ""}`;
      if (key !== emittedRef.current) {
        emittedRef.current = key;
        setState({ checks, hints });
      }
    };

    const id = window.setInterval(tick, SAMPLE_MS);

    return () => {
      tokenRef.current++; // invalidate any in-flight tick from this mount
      window.clearInterval(id);
      window.removeEventListener("deviceorientation", onOrientation);
      canvasRef.current = null;
      ctxRef.current = null;
      canvasSizeRef.current = { w: 0, h: 0 };
      orientationRef.current = null;
    };
  }, [active, videoRef]);

  const score = useMemo(
    () =>
      (state.checks.level ? 1 : 0) +
      (state.checks.light ? 1 : 0) +
      (state.checks.fits ? 1 : 0) +
      (state.checks.sharp ? 1 : 0),
    [state.checks],
  );

  return { checks: state.checks, score, hints: state.hints };
}
