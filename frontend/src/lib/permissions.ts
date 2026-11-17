"use client";

/**
 * permissions — THE AT-TAP PERMISSION GATE (2026-11-17, #46).
 *
 * User mandate: "if certain permissions are required it should pop up
 * automatically ... mic, camera." Browsers only allow a permission prompt
 * inside a user gesture — so EVERY gesture that starts a mic/camera
 * feature asks for the permission RIGHT THERE (the native browser popup
 * pops on the spot), and a denial says so honestly instead of the feature
 * silently doing nothing. Each helper stops the probe stream immediately:
 * the real engine opens its own stream afterwards.
 */

export type MediaPermissionKind = "mic" | "camera";

export async function ensureMediaPermission(kind: MediaPermissionKind): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return false;
  }
  try {
    const constraints: MediaStreamConstraints =
      kind === "mic" ? { audio: true } : { video: { facingMode: "environment" } };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    for (const track of stream.getTracks()) track.stop();
    return true;
  } catch {
    return false;
  }
}

export function permissionDeniedMessage(kind: MediaPermissionKind): string {
  return kind === "mic"
    ? "Mic permission nahi mili — browser settings > Site permissions mein allow karein, phir dobara try karein."
    : "Camera permission nahi mili — browser settings > Site permissions mein allow karein, phir dobara try karein.";
}
