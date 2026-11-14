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

// ---------------------------------------------------------------------------
// THE RETRY ALARM (user mandate, 2026-11-15): "notify in the msg AND outside
// the website… every and each time the system received a code send a msg and
// retry." When the engine announces an odd status code (429/5xx/network),
// the news travels OUTSIDE the page on two channels:
// 1. A native browser notification (when permission exists) — a teacher on
//    WhatsApp or another tab still learns the ride hit a bump and is
//    self-healing. Permission is asked lazily (never an ambush).
// 2. A tab-title pulse — "⚠ Retrying…" alternating with the real title, so
//    even a pinned tab or a locked phone's tab switcher tells the story.
// ---------------------------------------------------------------------------

const RETRY_NOTIFY_TITLE = "Still on it — SonarDocs";

export function notifyRetry(attempt: number, max: number, code?: number): void {
  try {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission === "default") {
      // A courtesy ask at the first hiccup — some engines only grant from a
      // gesture, and that is fine: the title pulse below needs no permission.
      void Notification.requestPermission().catch(() => undefined);
      return;
    }
    if (Notification.permission !== "granted") return;
    const n = new Notification(RETRY_NOTIFY_TITLE, {
      body: `Hiccup ${code ?? "network"} — retrying (attempt ${attempt} of ${max}). Your document is still coming.`,
      tag: "sonardocs-retry", // replace, never stack
      icon: "/mascot.png",
      badge: "/mascot.png",
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        /* some engines forbid focus from a notification */
      }
      n.close();
    };
  } catch {
    /* notifications are a courtesy — never a crash */
  }
}

let titlePulseTimer: ReturnType<typeof setInterval> | null = null;
let titlePulseOriginal: string | null = null;

/** Pulse the tab title while a retry rides: the ONLY outside channel that
 *  needs zero permission. `stopRetryTitlePulse()` restores the real title. */
export function startRetryTitlePulse(attempt: number, max: number, code?: number): void {
  try {
    if (typeof document === "undefined") return;
    if (titlePulseOriginal === null) titlePulseOriginal = document.title;
    stopRetryTitlePulse(true);
    const label = `\u26A0 ${code ?? "Network"} — retry ${attempt}/${max}`;
    let flip = false;
    titlePulseTimer = setInterval(() => {
      try {
        document.title = (flip = !flip)
          ? `${label} · SonarDocs`
          : titlePulseOriginal || "SonarDocs";
      } catch {
        /* the pulse is a courtesy — never a crash */
      }
    }, 1200);
    document.title = `${label} · SonarDocs`;
  } catch {
    /* a courtesy — never a crash */
  }
}

/** Stop the title pulse and restore the real title. `keepOriginal` skips
 *  the restore (used internally when re-starting the pulse). */
export function stopRetryTitlePulse(keepOriginal = false): void {
  try {
    if (titlePulseTimer !== null) {
      clearInterval(titlePulseTimer);
      titlePulseTimer = null;
    }
    if (!keepOriginal && titlePulseOriginal !== null && typeof document !== "undefined") {
      document.title = titlePulseOriginal;
      titlePulseOriginal = null;
    }
  } catch {
    /* a courtesy — never a crash */
  }
}
