"use client";

/**
 * THE DOC-READY ALARM (the spec's Section 3A — notifications both ways).
 *
 * When the AI finishes a document the teacher may be looking at another tab
 * or have the phone in their pocket. The news travels on channels that need
 * ZERO permission (user mandate, 2026-11-16: "a very powerful notification
 * system to distract him and notify him even though he never allowed
 * notifications"):
 *
 *   1. THE TAB TITLE — a counter flash "(2) Document ready · QuillBytes"
 *      alternating with the real title. No permission, works in every tab
 *      strip, pinned tab and phone tab switcher.
 *   2. THE FAVICON — a monochrome badge dot drawn onto the ink droplet.
 *   3. THE CHIME — the WebAudio two-note "it's done" lift, played even
 *      while the tab is hidden (the AudioContext was unlocked by the send
 *      gesture — no autoplay permission involved).
 *   4. THE NATIVE NOTIFICATION — a bonus channel, fired ONLY when the
 *      teacher granted permission at some earlier point. Never asked for
 *      here; its absence changes nothing.
 *
 * Everything arms through `announceLanded()` and clears itself the moment
 * the teacher comes back (visibilitychange/focus listeners below).
 */

const NOTIFY_TITLE = "Document tayyar — QuillBytes";
const NOTIFY_BODY = "Aap ka document ban gaya hai — kholein!";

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

/** Fire a native browser notification. Safe no-op without permission —
 *  every other channel in this module is permission-free by design. */
function fireNative(title: string, body: string, tag: string, onClick?: () => void): void {
  try {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    const n = new Notification(title, {
      body,
      tag, // replace, never stack
      icon: "/icon.svg",
      badge: "/icon.svg",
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

/** The native doc-ready notification (bonus channel). */
export function notifyDocReady(onClick?: () => void): void {
  fireNative(NOTIFY_TITLE, NOTIFY_BODY, "quillbytes-doc-ready", onClick);
}

// ---------------------------------------------------------------------------
// THE CHIME — WebAudio, no files, no permission; unlocked by any earlier
// user gesture (the send tap calls primeChimeAudio() inside the gesture).
// ---------------------------------------------------------------------------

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

/** Call inside a user gesture (the send) so the chime can sound later,
 *  even while the tab is hidden. Sticky activation does the rest. */
export function primeChimeAudio(): void {
  void ctx();
}

function scheduleNotes(
  ac: AudioContext,
  base: number,
  gain: number,
  pairs: Array<[number, number, number]>,
): void {
  try {
    const master = ac.createGain();
    master.gain.value = gain;
    master.connect(ac.destination);
    for (const [freq, at, dur] of pairs) {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0, base + at);
      g.gain.linearRampToValueAtTime(1, base + at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, base + at + dur);
      osc.connect(g);
      g.connect(master);
      osc.start(base + at);
      osc.stop(base + at + dur + 0.05);
    }
  } catch {
    /* sound is a courtesy — never a crash */
  }
}

const READY_LIFT: Array<[number, number, number]> = [
  [659.25, 0, 0.22], // E5
  [880.0, 0.16, 0.3], // A5 — the "it's done" lift
];

/** The IN-APP sound: a soft two-note chime (E5 → A5), ~0.4s, quiet. */
export function playReadyChime(): void {
  try {
    const ac = ctx();
    if (!ac) return;
    scheduleNotes(ac, ac.currentTime, 0.12, READY_LIFT);
  } catch {
    /* sound is a courtesy — never a crash */
  }
}

/** THE AWAY CHIME — the teacher is elsewhere, so the chime knocks three
 *  times for a document (rising, impossible to miss) and once, softly,
 *  for a plain reply. */
export function playAwayChime(isDoc: boolean): void {
  try {
    const ac = ctx();
    if (!ac) return;
    const now = ac.currentTime;
    if (isDoc) {
      scheduleNotes(ac, now, 0.11, READY_LIFT);
      scheduleNotes(ac, now + 1.15, 0.14, READY_LIFT);
      scheduleNotes(ac, now + 2.3, 0.18, READY_LIFT);
    } else {
      scheduleNotes(ac, now, 0.08, [[659.25, 0, 0.18]]);
    }
  } catch {
    /* sound is a courtesy — never a crash */
  }
}

// ---------------------------------------------------------------------------
// THE RETRY ALARM (user mandate, 2026-11-15): when the engine announces an
// odd status code, the news travels outside the page — native notification
// (when permitted) + the tab-title pulse below.
// ---------------------------------------------------------------------------

const RETRY_NOTIFY_TITLE = "Kaam chal raha hai — QuillBytes";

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
    fireNative(
      RETRY_NOTIFY_TITLE,
      `Thoda ruk kar dobara koshish chal rahi hai (${attempt}/${max}) — aap ka document ban raha hai.`,
      "quillbytes-retry",
    );
  } catch {
    /* notifications are a courtesy — never a crash */
  }
}

// ---------------------------------------------------------------------------
// THE TAB TITLE — ONE pulse seat, two tenants. The retry pulse owns the
// title while a ride is healing; the attention bell owns it while the
// teacher is away. When the retry ends and the bell still has unread news,
// the title hands straight back to the bell instead of going quiet.
// ---------------------------------------------------------------------------

let pulseTimer: ReturnType<typeof setInterval> | null = null;
let pulseOriginal: string | null = null;
let activePulse: "retry" | "attention" | null = null;

function clearPulse(restore: boolean): void {
  try {
    if (pulseTimer !== null) {
      clearInterval(pulseTimer);
      pulseTimer = null;
    }
    if (restore && pulseOriginal !== null && typeof document !== "undefined") {
      document.title = pulseOriginal;
    }
    if (restore) pulseOriginal = null;
  } catch {
    /* a courtesy — never a crash */
  } finally {
    activePulse = null;
  }
}

function setPulse(kind: "retry" | "attention", label: string): void {
  try {
    if (typeof document === "undefined") return;
    if (pulseOriginal === null) pulseOriginal = document.title;
    if (pulseTimer !== null) {
      clearInterval(pulseTimer);
      pulseTimer = null;
    }
    activePulse = kind;
    let flip = false;
    pulseTimer = setInterval(() => {
      try {
        document.title = (flip = !flip)
          ? `${label} · QuillBytes`
          : pulseOriginal || "QuillBytes";
      } catch {
        /* the pulse is a courtesy — never a crash */
      }
    }, 1200);
    document.title = `${label} · QuillBytes`;
  } catch {
    /* a courtesy — never a crash */
  }
}

/** Pulse the tab title while a retry rides: the ONLY outside channel that
 *  needs zero permission. */
export function startRetryTitlePulse(attempt: number, max: number, _code?: number): void {
  // THE JARGON LAW (the sweep chunk): the tab pulse speaks the situation —
  // never the raw status code.
  setPulse("retry", `\u26A0 dobara koshish ${attempt}/${max}`);
}

/** Stop the retry pulse. If the away bell still has unread news while the
 *  teacher is out, the title hands over to it instead of going quiet. */
export function stopRetryTitlePulse(keepOriginal = false): void {
  try {
    if (activePulse !== "retry") return; // the attention bell owns the title
    if (!keepOriginal && attentionCount > 0 && tabIsHidden()) {
      setPulse("attention", attentionTitle());
      return;
    }
    clearPulse(!keepOriginal);
  } catch {
    /* a courtesy — never a crash */
  }
}

// ---------------------------------------------------------------------------
// THE AWAY BELL — the favicon badge. A monochrome dot over a hand-drawn ink
// droplet, rendered with pure canvas primitives (same cel palette as the
// mascot): NO image fetch, NO async, NO canvas taint — deterministic in
// every browser. The node is removed on return.
// ---------------------------------------------------------------------------

function drawBadgeIcon(): string | null {
  try {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const g = canvas.getContext("2d");
    if (!g) return null;

    // THE INK BLOB — the mascot's silhouette, from the cel palette.
    g.beginPath();
    g.moveTo(32, 7);
    g.bezierCurveTo(43, 8, 53, 17, 54, 30);
    g.bezierCurveTo(55, 44, 45, 56, 32, 56);
    g.bezierCurveTo(19, 56, 9, 45, 10, 31);
    g.bezierCurveTo(11, 18, 21, 8, 32, 7);
    g.closePath();
    g.fillStyle = "#242429";
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = "#08080a";
    g.stroke();

    // THE LIT ZONE + THE GLINT — flat toon tones, hard edges.
    g.beginPath();
    g.ellipse(25, 24, 13, 11, 0, 0, Math.PI * 2);
    g.fillStyle = "#46464e";
    g.fill();
    g.beginPath();
    g.ellipse(24, 22, 5.5, 8, -0.42, 0, Math.PI * 2);
    g.fillStyle = "#fafafc";
    g.fill();

    // THE DOT — solid ink with a white ring, top-right: the unread mark.
    g.beginPath();
    g.arc(50, 14, 10, 0, Math.PI * 2);
    g.fillStyle = "#18181b";
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = "#ffffff";
    g.stroke();

    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/* THE BADGE NODE — a dedicated <link> appended LAST (the tab strip takes
 * the last icon). React owns the original icon link and would revert a
 * mutated href; it never touches ours, and clearFaviconBadge removes the
 * node outright. */
let badgeLink: HTMLLinkElement | null = null;

export function badgeFavicon(): void {
  try {
    if (badgeLink || typeof document === "undefined") return;
    const href = drawBadgeIcon();
    if (!href) return;
    const link = document.createElement("link");
    link.id = "sd-badge-icon";
    link.rel = "icon";
    link.href = href;
    document.head.appendChild(link);
    badgeLink = link;
  } catch {
    /* a courtesy — never a crash */
  }
}

export function clearFaviconBadge(): void {
  try {
    if (badgeLink) {
      badgeLink.remove();
      badgeLink = null;
    }
  } catch {
    badgeLink = null;
  }
}

// ---------------------------------------------------------------------------
// THE ONE ENTRY POINT — every landed turn (document or plain reply) comes
// through here. Returns TRUE when the teacher was away (the caller then
// arms the return choreography: the circling highlight + the doc sheet).
// ---------------------------------------------------------------------------

export interface LandedNotice {
  isDoc: boolean;
  /** Plain replies carry a text preview for the native notification. */
  preview?: string;
  /** Where the doc-ready notification's tap lands. */
  onDocClick?: () => void;
}

let attentionCount = 0;
let lastAttentionLabel = "Quill replied";

function attentionTitle(): string {
  return attentionCount > 1 ? `(${attentionCount}) ${lastAttentionLabel}` : lastAttentionLabel;
}

export function announceLanded(opts: LandedNotice): boolean {
  const hidden = tabIsHidden();
  installAwayBellListeners();
  if (!hidden) {
    // The teacher is watching — the chime celebrates a document, a plain
    // reply needs nothing (it is already on screen).
    if (opts.isDoc) playReadyChime();
    return false;
  }
  attentionCount += 1;
  lastAttentionLabel = opts.isDoc ? "Document ready" : "Quill replied";
  setPulse("attention", attentionTitle());
  badgeFavicon();
  playAwayChime(opts.isDoc);
  if (opts.isDoc) {
    notifyDocReady(opts.onDocClick);
  } else {
    fireNative(
      "Quill replied — QuillBytes",
      (opts.preview || "Open QuillBytes — Quill has news.").slice(0, 140),
      "quillbytes-reply",
    );
  }
  return true;
}

/** The teacher came back: the title, the favicon and the counter all go
 *  quiet again. Wired once, from the first announce. */
export function clearAttention(): void {
  attentionCount = 0;
  clearFaviconBadge();
  if (activePulse === "attention") clearPulse(true);
}

let bellInstalled = false;

function installAwayBellListeners(): void {
  if (bellInstalled || typeof window === "undefined") return;
  bellInstalled = true;
  const onBack = () => {
    try {
      if (!tabIsHidden()) clearAttention();
    } catch {
      /* a courtesy — never a crash */
    }
  };
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
  window.addEventListener("pageshow", onBack);
}

// THE QA HANDLE — in-page probes (the established verification pattern):
// window.__sdAwayBell.state() / .announce() / .clear() / .prime()
if (typeof window !== "undefined") {
  try {
    (window as unknown as { __sdAwayBell?: unknown }).__sdAwayBell = {
      announce: announceLanded,
      clear: clearAttention,
      prime: primeChimeAudio,
      state: () => ({
        count: attentionCount,
        pulse: activePulse,
        title: typeof document !== "undefined" ? document.title : "",
        badged: badgeLink !== null,
      }),
    };
  } catch {
    /* a courtesy — never a crash */
  }
}
