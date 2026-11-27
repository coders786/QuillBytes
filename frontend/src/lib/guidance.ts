"use client";

/**
 * THE SPLIT-SECOND GUIDANCE ENGINE (the "Highlight & Pop" system).
 *
 * The user must never wonder "What just happened?" or "Where do I tap
 * next?". Every state change, error, or AI action can call
 * triggerGuidancePop to, in one shot:
 *
 *   1. scroll the target into the mobile thumb zone (centered),
 *   2. play the 250ms cubic-bezier scale pop (0.96 -> 1.0, overshooting
 *      gently through 1.03),
 *   3. flash the element's border/background for 500ms with a
 *      high-contrast status tint,
 *   4. float a pill badge pointing at the element ("Tap here to view PDF"),
 *      which self-dismisses.
 *
 * Colors (the spec's exact tints):
 *   - "blue"    #EBF5FF  — AI updates ("Updated Date Field ✨")
 *   - "amber"   #FEF3C7  — auto-fixes / warnings
 *   - "emerald" #D1FAE5  — completed generation
 */

export type GuidanceColor = "blue" | "amber" | "emerald";

const TINTS: Record<GuidanceColor, { border: string; bg: string; pillBg: string; pillBorder: string; pillText: string }> = {
  blue: {
    border: "#93c5fd",
    bg: "#EBF5FF",
    pillBg: "#1e3a5f",
    pillBorder: "#1e3a5f",
    pillText: "#ffffff",
  },
  amber: {
    border: "#f59e0b",
    bg: "#FEF3C7",
    pillBg: "#92400e",
    pillBorder: "#b45309",
    pillText: "#ffffff",
  },
  emerald: {
    border: "#34d399",
    bg: "#D1FAE5",
    pillBg: "#065f46",
    pillBorder: "#047857",
    pillText: "#ffffff",
  },
};

/** Resolve a target from an id OR an element; ids are the public API the
 *  spec pins (triggerGuidancePop(elementId, badgeText, statusColor)). */
function resolveTarget(
  target: string | Element | HTMLElement | null | undefined
): HTMLElement | null {
  if (!target) return null;
  if (typeof target === "string") {
    if (typeof document === "undefined") return null;
    return document.getElementById(target);
  }
  return target instanceof HTMLElement ? target : null;
}

/** Remove a pill badge by id (safe to call on unmount paths). */
export function dismissGuidanceBadge(badgeId: string): void {
  if (typeof document === "undefined") return;
  document.getElementById(badgeId)?.remove();
}

export function triggerGuidancePop(
  target: string | Element | HTMLElement | null | undefined,
  badgeText?: string,
  statusColor: GuidanceColor = "blue",
  opts?: {
    badgeId?: string;
    flashMs?: number;
    badgeMs?: number;
    /** #57 THE CALM GUIDE: `pop: false` skips the 250ms scale pop and
     *  `flash: false` skips the border/background tint flash — the caller
     *  keeps only the smart scroll + the floating badge (the one pointer
     *  that guides). A landing that already pops (the card's own mount
     *  animation, a green button that a green flash can't highlight) must
     *  not stack five effects into noise. */
    pop?: boolean;
    flash?: boolean;
  }
): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const el = resolveTarget(target);
  if (!el) return null;
  const tint = TINTS[statusColor] || TINTS.blue;
  const flashMs = opts?.flashMs ?? 500;

  // (1) The scroll — ONLY when the target is actually off-screen (found
  // live 2026-11-17: the unconditional center-yank "dragged the page up"
  // on every arrival — a card already in view must never move the page).
  try {
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const visible = r.top >= 0 && r.bottom <= vh && r.height <= vh;
    if (!visible) {
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }
  } catch {
    /* older engines */
  }

  // (2) The Pop — 250ms scale. Restart cleanly if a pop is mid-flight.
  if (opts?.pop !== false) {
    el.classList.remove("sd-guidance-pop");
    // force a reflow so the animation replays
    void el.offsetWidth;
    el.classList.add("sd-guidance-pop");
    window.setTimeout(() => el.classList.remove("sd-guidance-pop"), 300);
  }

  // (3) The Split-Second Highlight — 500ms flash, then settle.
  if (opts?.flash !== false) {
    const prevBoxShadow = el.style.boxShadow;
    const prevBg = el.style.backgroundColor;
    el.classList.add("sd-guidance-flash");
    el.style.boxShadow = `0 0 0 2px ${tint.border}`;
    el.style.backgroundColor = tint.bg;
    window.setTimeout(() => {
      el.classList.remove("sd-guidance-flash");
      el.style.boxShadow = prevBoxShadow;
      el.style.backgroundColor = prevBg;
    }, flashMs);
  }

  // (4) The directional pill badge — floats above the element, points down.
  if (badgeText) {
    const badgeId = opts?.badgeId || `sd-guidance-badge-${Math.random().toString(36).slice(2)}`;
    document.getElementById(badgeId)?.remove();
    const pill = document.createElement("div");
    pill.id = badgeId;
    pill.setAttribute("role", "status");
    pill.setAttribute("aria-live", "polite");
    pill.textContent = badgeText;
    pill.className = "sd-guidance-badge";
    pill.style.cssText += `background:${tint.pillBg};border-color:${tint.pillBorder};color:${tint.pillText};`;
    document.body.appendChild(pill);

    const place = () => {
      const r = el.getBoundingClientRect();
      pill.style.left = `${Math.max(8, Math.min(window.innerWidth - pill.offsetWidth - 8, r.left + r.width / 2 - pill.offsetWidth / 2))}px`;
      const above = r.top - pill.offsetHeight - 10;
      pill.style.top = `${above >= 8 ? above : r.bottom + 10}px`;
    };
    requestAnimationFrame(place);
    window.setTimeout(place, 350); // after the scroll settles
    window.setTimeout(() => pill.remove(), opts?.badgeMs ?? 2200);
  }
  return el;
}
