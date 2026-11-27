"use client";

import { useEffect, useRef } from "react";

/**
 * THE GUIDERS (worklog #38) — research-shaped guidance on top of the
 * Highlight & Pop engine (guidance.ts):
 *
 *  1. THE VERIFIED IDLE WINDOW. NN/g: tours get dismissed unread — the
 *     moment of need is the right teaching moment, and the verified
 *     idle gap is how "the teacher is stuck" is detected. Idle means:
 *     no pointer / key / wheel / touch / scroll activity AND the tab
 *     visible, for a full window (30s phone, 22s desktop). Any activity
 *     resets the window; hidden tabs never accumulate idle.
 *
 *  2. THE DELIVERY PILL — the "where did my file go" killer. After any
 *     download fallback resolves, one fixed bottom pill tells the teacher
 *     in Roman Urdu exactly where the file landed, then removes itself.
 *     Nothing persists (the self-clearing law of #37 holds).
 *
 *  3. ONCE-FLAGS — localStorage helpers so every first-run hint fires
 *     exactly once per browser, ever.
 *
 * All motion is transform/opacity; reduced-motion gets a plain fade
 * (globals.css switches the animation off).
 */

/* ---------------- once-flags ---------------- */

export function seenOnce(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function markSeen(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    /* private mode — the hint may re-show; harmless */
  }
}

/* ---------------- the delivery pill ---------------- */

const PILL_ID = "sd-delivery-pill";

export function flashDeliveryPill(text: string, ms = 5000): void {
  if (typeof document === "undefined") return;
  document.getElementById(PILL_ID)?.remove();
  const pill = document.createElement("div");
  pill.id = PILL_ID;
  pill.setAttribute("role", "status");
  pill.setAttribute("aria-live", "polite");
  pill.textContent = text;
  pill.className = "sd-delivery-pill";
  document.body.appendChild(pill);
  window.setTimeout(() => pill.remove(), ms);
}

/* ---------------- the verified idle window ---------------- */

const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = [
  "pointermove",
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
  "scroll",
];

export function useIdleWindow(onIdle: () => void, idleMs: number, enabled: boolean): void {
  // The callback is read through a ref so callers can pass an inline
  // closure without re-binding the listeners every render. The ref is
  // refreshed in an EFFECT (React's refs law: never write ref.current
  // during render — the render phase must stay pure).
  const cbRef = useRef(onIdle);
  useEffect(() => {
    cbRef.current = onIdle;
  }, [onIdle]);

  const lastRef = useRef<number>(0);
  const firedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!enabled) return;
    lastRef.current = Date.now();
    const bump = () => {
      lastRef.current = Date.now();
      firedRef.current = false;
    };
    for (const ev of ACTIVITY_EVENTS) {
      window.addEventListener(ev, bump, { passive: true, capture: true });
    }
    const vis = () => {
      if (document.hidden) lastRef.current = Date.now();
    };
    document.addEventListener("visibilitychange", vis);
    const iv = window.setInterval(() => {
      if (document.hidden) {
        lastRef.current = Date.now();
        return;
      }
      if (Date.now() - lastRef.current >= idleMs) {
        if (firedRef.current) return; // one fire per idle stretch
        firedRef.current = true;
        cbRef.current();
      }
    }, 2000);
    return () => {
      for (const ev of ACTIVITY_EVENTS) {
        window.removeEventListener(ev, bump, { capture: true } as EventListenerOptions);
      }
      document.removeEventListener("visibilitychange", vis);
      window.clearInterval(iv);
    };
  }, [enabled, idleMs]);
}

/* ---------------- shared context keys ---------------- */

export const GUIDE_KEYS = {
  idleDocReady: "sd.guide.idle-doc.v1",
  idleEmpty: "sd.guide.idle-empty.v1",
} as const;
