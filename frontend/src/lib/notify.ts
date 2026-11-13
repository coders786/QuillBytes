"use client";

/**
 * THE DOC-READY ALARM (the spec's Section 3A — notifications both ways).
 *
 * When the AI finishes a document the teacher may be looking at another tab
 * or have the phone in their pocket, so the news travels on TWO channels:
 *
 * 1. OUT-OF-APP — the Web Notifications API: a native system/browser
 *    notification ("Your document has been generated and is ready to view!")
 *    fired ONLY when the tab is hidden or unfocused. The permission is asked
 *    at a natural gesture (the modal's Generate tap), never as a popup ambush.
 * 2. IN-APP — a soft two-note chime (WebAudio, no audio files) + the page's
 *    toast, when the teacher IS looking at the app.
 */

const NOTIFY_TITLE = "Document ready — SonarDocs";
const NOTIFY_BODY = "Your document has been generated and is ready to view!";

/** Ask for notification permission ONCE, from a user gesture (the Generate
 *  tap). Resolves "granted" | "denied" | "default" | "unsupported". */
export async function requestNotifyPermission(): Promise<string> {
  try {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    if (Notification.permission !== "default") return Notification.permission;
    return await Notification.requestPermission();
  } catch {
    return "unsupported";
  }
}

/** True when the teacher is NOT looking at the app right now. */
export function tabIsHidden(): boolean {
  if (typeof document === "undefined") return true;
  return document.hidden || !document.hasFocus();
}

/** Fire the native browser notification (out-of-app channel). Safe no-op
 *  without permission. Clicking it focuses the tab and runs `onClick`. */
export function notifyDocReady(onClick?: () => void): void {
  try {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    const n = new Notification(NOTIFY_TITLE, {
      body: NOTIFY_BODY,
      tag: "sonardocs-doc-ready", // replace, never stack
      icon: "/mascot.png",
      badge: "/mascot.png",
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        /* some engines forbid focus from a notification */
      }
      onClick?.();
      n.close();
    };
  } catch {
    /* notifications are a courtesy — never a crash */
  }
}

let audioCtx: AudioContext | null = null;

function ctx(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

/** The IN-APP sound: a soft two-note chime (E5 → A5), ~0.4s, quiet. */
export function playReadyChime(): void {
  try {
    const ac = ctx();
    if (!ac) return;
    const now = ac.currentTime;
    const master = ac.createGain();
    master.gain.value = 0.12;
    master.connect(ac.destination);
    const note = (freq: number, at: number, dur: number) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(1, now + at + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + at + dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + at);
      osc.stop(now + at + dur + 0.05);
    };
    note(659.25, 0, 0.22); // E5
    note(880.0, 0.16, 0.3); // A5 — the "it's done" lift
  } catch {
    /* sound is a courtesy — never a crash */
  }
}

/** The full DOC-READY alarm: hidden tab → native notification; visible tab →
 *  the chime (the page shows the toast itself). */
export function alarmDocReady(onClick?: () => void): void {
  if (tabIsHidden()) {
    notifyDocReady(onClick);
  } else {
    playReadyChime();
  }
}
