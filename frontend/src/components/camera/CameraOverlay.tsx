"use client";

/**
 * CameraOverlay — full-screen paper camera with live capture guidance.
 *
 * Renders ONLY while `open`. Rear camera preferred (gallery pick covers
 * desktops), guidance comes from useCameraGuidance, and both capture paths
 * (shutter + gallery) funnel through the same JPEG downscale pipeline:
 * long edge ≤ 1600px, quality 0.85, handed to the parent via onCapture().
 *
 * Strict-mode safe: one getUserMedia per overlay-open even when React
 * double-mounts in dev (acquisition promise is cached + teardown deferred).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, JSX } from "react";
import { CameraOff, Image as ImageIcon, Loader2, X, Zap } from "@/components/icons";
import { requestOrientationPermission, useCameraGuidance } from "@/hooks/useCameraGuidance";
import type { GuidanceChecks } from "@/hooks/useCameraGuidance";

export interface CameraOverlayProps {
  open: boolean;
  onClose: () => void;
  onCapture: (dataUrl: string) => void; // JPEG data URL, ≤2048px long edge
}

/** Captures are downscaled so the long edge never exceeds 2048px — THE
 *  VISION FIDELITY LAW (#96): 1600px erased the nuqta dots and faint
 *  handwriting the paper engine reads; the camera is the app's primary
 *  eyes, so it keeps the ink alive (matches the gallery's 2048 law). */
const MAX_CAPTURE_EDGE = 2048;
/** JPEG quality for shutter captures and gallery imports — 0.9 so thin
 *  strokes survive compression (was 0.85; the dots paid for it). */
const JPEG_QUALITY = 0.9;
/** Shutter unlocks at 3 of 4 guidance checks (all 4 is the ideal shot). */
const MIN_SCORE = 3;
/** How long a gallery-read failure stays on the pill before hints return. */
const NOTICE_MS = 2500;

/** HUD order — also the priority order for the top pill's failing hint. */
const CHECK_ORDER = ["level", "light", "fits", "sharp"] as const;
const LABELS: Record<keyof GuidanceChecks, string> = {
  level: "Level",
  light: "Light",
  fits: "Fits",
  sharp: "Sharp",
};

type CamState = "idle" | "pending" | "ok" | "error";

/** Draw any raster source to a JPEG data URL, long edge capped at MAX_CAPTURE_EDGE. */
function drawToJpeg(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_CAPTURE_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.drawImage(source, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/**
 * Decode a picked file for the canvas. Prefers createImageBitmap (bakes the
 * phone's EXIF rotation in with "from-image"); falls back to <img> + a tracked
 * object URL. `trackedUrls` collects URLs so an unmount mid-decode still revokes.
 */
async function decodeFile(file: File, trackedUrls: Set<string>): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // fall through to the <img> path
    }
  }
  const url = URL.createObjectURL(file);
  trackedUrls.add(url);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("could not decode image"));
      el.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => {
        trackedUrls.delete(url);
        URL.revokeObjectURL(url);
      },
    };
  } catch (err) {
    trackedUrls.delete(url);
    URL.revokeObjectURL(url);
    throw err;
  }
}

export default function CameraOverlay({
  open,
  onClose,
  onCapture,
}: CameraOverlayProps): JSX.Element | null {
  const [camState, setCamState] = useState<CamState>("idle");
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** In-flight acquisition — cached so a strict-mode double mount calls getUserMedia once. */
  const acquireRef = useRef<Promise<MediaStream> | null>(null);
  /** The effect-run that currently owns the camera (alive=false once cleaned up). */
  const sessionRef = useRef<{ alive: boolean } | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const noticeTimerRef = useRef<number | null>(null);

  const guidanceActive = open && camState === "ok";
  const { checks, score, hints } = useCameraGuidance(videoRef, guidanceActive);

  /** Stop every track, drop the video source, reset torch + acquisition state. */
  const releaseCamera = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    const video = videoRef.current;
    if (video) video.srcObject = null;
    acquireRef.current = null;
    setCamState("idle");
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  // --- camera lifecycle ------------------------------------------------------
  useEffect(() => {
    if (!open) return;

    // A strict-mode re-run (or a quick close→reopen) arrives right after this
    // effect's cleanup scheduled the deferred teardown — cancel it and reclaim
    // the same session/stream instead of re-asking for the camera.
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }

    const session = { alive: true };
    sessionRef.current = session;
    setCamState("pending");
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setNotice(null);

    if (!acquireRef.current) {
      const acquire = (async (): Promise<MediaStream> => {
        try {
          // Rear camera, ideally 1920px wide — plenty for OCR after downscale.
          return await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment", width: { ideal: 1920 } },
          });
        } catch {
          // No rear camera (desktops) or facingMode rejected — any camera will do.
          return navigator.mediaDevices.getUserMedia({ video: true });
        }
      })();
      acquireRef.current = acquire;

      void acquire.then(
        (stream) => {
          if (acquireRef.current !== acquire) {
            // Superseded by a newer acquisition (closed + reopened while the
            // permission prompt was up) — release this orphan immediately.
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          acquireRef.current = null;
          const owner = sessionRef.current;
          if (!owner || !owner.alive) {
            // Overlay closed while the prompt was up — nobody will show this.
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          const video = videoRef.current;
          if (video && video.srcObject !== stream) {
            video.srcObject = stream;
            void video.play().catch(() => {});
          }
          const track = stream.getVideoTracks()[0];
          const caps = track?.getCapabilities?.() as
            | (MediaTrackCapabilities & { torch?: boolean })
            | undefined;
          setTorchSupported(caps?.torch === true);
          setCamState("ok");
        },
        () => {
          if (acquireRef.current !== acquire) return;
          acquireRef.current = null;
          const owner = sessionRef.current;
          if (!owner || !owner.alive) return;
          setCamState("error");
        },
      );
    }

    return () => {
      session.alive = false;
      // Deferred teardown: in React strict mode the effect re-runs immediately
      // after cleanup and cancels this timer, keeping the single stream alive.
      // On a real close/unmount the timer fires and releases the camera.
      if (stopTimerRef.current !== null) window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = window.setTimeout(() => {
        stopTimerRef.current = null;
        releaseCamera();
      }, 0);
    };
  }, [open, releaseCamera]);

  // --- belt-and-braces attach (covers any ref/commit timing edge case) -------
  useEffect(() => {
    if (!open || camState !== "ok") return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => {});
    }
  }, [open, camState]);

  // iOS needs an explicit permission ask for DeviceOrientationEvent; harmless no-op elsewhere.
  useEffect(() => {
    if (!open) return;
    void requestOrientationPermission();
  }, [open]);

  // Escape closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Final unmount: revoke any gallery object URLs, drop the notice timer.
  // (Camera track teardown is handled by the deferred timer above.)
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);

  // --- derived UI state ------------------------------------------------------
  const allPass = score === 4;
  const firstHint = CHECK_ORDER.map((k) => hints[k]).find(Boolean) ?? null;
  const canCapture = score >= MIN_SCORE;

  let gateMessage: string;
  if (notice) gateMessage = notice;
  else if (allPass) gateMessage = "Looks good — capture";
  else if (firstHint) gateMessage = firstHint;
  else gateMessage = camState === "pending" ? "Getting the camera ready…" : "Hold the paper in view";

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, NOTICE_MS);
  }, []);

  /** Shared exit: release the camera, hand over the JPEG, then close. */
  const finish = useCallback(
    (dataUrl: string) => {
      releaseCamera();
      onCapture(dataUrl);
      onClose();
    },
    [onCapture, onClose, releaseCamera],
  );

  const handleCapture = useCallback(() => {
    if (!canCapture) return;
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    // Full-resolution frame, NOT the 160px guidance buffer.
    let dataUrl: string;
    try {
      dataUrl = drawToJpeg(video, video.videoWidth, video.videoHeight);
    } catch {
      return;
    }
    finish(dataUrl);
  }, [canCapture, finish]);

  const handlePick = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const input = e.target;
      const file = input.files?.[0];
      input.value = ""; // allow re-picking the same file later
      if (!file) return;
      try {
        const decoded = await decodeFile(file, objectUrlsRef.current);
        try {
          const dataUrl = drawToJpeg(decoded.source, decoded.width, decoded.height);
          finish(dataUrl);
        } finally {
          decoded.release();
        }
      } catch {
        showNotice("Couldn't read that image — try another");
      }
    },
    [finish, showNotice],
  );

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      // "torch" is not in lib.dom's MediaTrackConstraintSet — widen it locally.
      type TorchConstraints = MediaTrackConstraints & {
        advanced?: Array<MediaTrackConstraintSet & { torch?: boolean }>;
      };
      await track.applyConstraints({ advanced: [{ torch: next }] } as TorchConstraints);
      setTorchOn(next);
    } catch {
      // Some phones advertise torch but refuse it (busy flash) — ignore quietly.
    }
  }, [torchOn]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black"
      role="dialog"
      aria-modal="true"
      aria-label="Photograph the exam paper"
    >
      {camState === "error" ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-4 px-8 text-center">
          <CameraOff className="h-10 w-10 text-zinc-500" aria-hidden="true" />
          <p className="text-sm text-zinc-300">Camera unavailable — check permission</p>
          {/* BUGFIX: the gallery pick must survive camera failure — desktop
              users (no webcam) and denied permissions would otherwise hit a
              dead end with no way to send a paper photo. */}
          <div className="flex items-center gap-3 mt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-white px-6 py-2 text-sm font-medium text-zinc-900 transition active:scale-95"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Choose a photo from your device"
              className="rounded-full border border-white/40 px-6 py-2 text-sm font-medium text-white transition active:scale-95"
            >
              Choose a photo
            </button>
          </div>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="h-full w-full object-cover"
          />

          {camState === "pending" && (
            <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <Loader2 className="h-8 w-8 animate-spin text-white/70" />
            </div>
          )}

          {/* top zone: close + capture-gate pill */}
          <div className="absolute inset-x-0 top-0 flex items-center gap-3 px-4 pt-[max(env(safe-area-inset-top),1rem)]">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close camera"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/80 transition active:scale-95"
            >
              <X className="h-6 w-6" aria-hidden="true" />
            </button>
            <div className="flex min-w-0 flex-1 justify-center">
              <div className="flex max-w-full items-center gap-2 rounded-full bg-black/60 px-4 py-1.5 text-sm text-white">
                {allPass && !notice && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-800" aria-hidden="true" />
                )}
                <span className="truncate">{gateMessage}</span>
              </div>
            </div>
            <div className="h-11 w-11 shrink-0" aria-hidden="true" />
          </div>

          {/* bottom zone: status pills + torch / shutter / gallery */}
          <div className="absolute inset-x-0 bottom-0 pb-[max(env(safe-area-inset-bottom),1.25rem)]">
            <div aria-live="polite" className="flex flex-wrap items-center justify-center gap-2 px-4 pb-5">
              {CHECK_ORDER.map((key) => (
                <span
                  key={key}
                  aria-label={`${LABELS[key]}: ${checks[key] ? "good" : "needs work"}`}
                  className="flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs text-white"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${checks[key] ? "bg-zinc-800" : "bg-white/30"}`}
                    aria-hidden="true"
                  />
                  {LABELS[key]}
                </span>
              ))}
            </div>
            <div className="flex items-center justify-between px-8">
              {torchSupported ? (
                <button
                  type="button"
                  onClick={toggleTorch}
                  aria-pressed={torchOn}
                  aria-label={torchOn ? "Turn light off" : "Turn light on"}
                  className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 ${
                    torchOn ? "bg-white/20 text-white" : "text-white/80"
                  }`}
                >
                  <Zap className="h-6 w-6" aria-hidden="true" />
                </button>
              ) : (
                <div className="h-11 w-11" aria-hidden="true" />
              )}

              <button
                type="button"
                onClick={handleCapture}
                disabled={!canCapture}
                aria-disabled={!canCapture}
                title={canCapture ? "Capture photo" : firstHint ?? "Hold the paper in view"}
                aria-label="Capture photo"
                className={`h-[72px] w-[72px] rounded-full border-4 border-white bg-white/10 transition active:scale-90 ${
                  !canCapture ? "cursor-not-allowed scale-95 opacity-40" : ""
                }`}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Choose a photo from your device"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 transition active:scale-95"
              >
                <ImageIcon className="h-6 w-6" aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Rendered in BOTH states — the error screen's "Choose a photo" and
          the bottom-zone gallery button share this one input. */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePick}
      />
    </div>
  );
}
