"use client";

/**
 * THE MORPH (the spec's Section 3B — "Pop-up to Chat").
 *
 * When the AI finishes the document, the question pop-up does not just
 * vanish: it GLows (bright border highlight), then smoothly SHRINKS into a
 * sleek glowing animated LINE, the line TRAVELS down into the active chat
 * feed and MERGES (expands + dissolves) into the AI message container that
 * holds the freshly generated document — which is already popping in.
 *
 * One WAAPI chain, four phases, always self-cleaning (a hiccup anywhere
 * just removes the line and resolves — the chat keeps working).
 */

const GLOW = "#10b981"; // emerald — the "generated" color

/** Run the full morph: card → line → merge into `target`. Resolves when the
 *  show is over (or immediately, best-effort, if anything is missing). */
export async function morphModalToChat(
  card: HTMLElement | null,
  target: HTMLElement | null,
  opts?: { onMerged?: () => void }
): Promise<void> {
  if (typeof document === "undefined") return;
  if (!card) return;

  // Where the modal is now.
  const rect = card.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  // Where the document landed.
  const tRect = target?.getBoundingClientRect();

  // ---- PHASE 1 — THE HIGHLIGHT: a bright glowing border (subtle, 450ms).
  try {
    await card.animate(
      [
        { boxShadow: "0 0 0 0 rgba(16,185,129,0)" },
        { boxShadow: `0 0 0 4px rgba(16,185,129,0.55), 0 0 34px 6px rgba(16,185,129,0.35)` },
        { boxShadow: `0 0 0 3px rgba(16,185,129,0.4), 0 0 22px 4px rgba(16,185,129,0.25)` },
      ],
      { duration: 450, easing: "ease-out", fill: "forwards" }
    ).finished;
  } catch {
    /* animation optional */
  }

  // The line that will carry the morph — one glowing bar, exactly as wide
  // as the modal, parked over the modal's center.
  const line = document.createElement("div");
  line.setAttribute("aria-hidden", "true");
  const lineW = Math.max(160, rect.width * 0.9);
  line.style.cssText = [
    "position: fixed",
    `left: ${cx - lineW / 2}px`,
    "top: -9999px",
    `width: ${lineW}px`,
    "height: 4px",
    "border-radius: 999px",
    "z-index: 9999",
    "pointer-events: none",
    `background: linear-gradient(90deg, rgba(16,185,129,0) 0%, ${GLOW} 18%, #6ee7b7 50%, ${GLOW} 82%, rgba(16,185,129,0) 100%)`,
    `box-shadow: 0 0 18px 2px rgba(16,185,129,0.65)`,
    "opacity: 0",
  ].join(";");
  document.body.appendChild(line);

  const startY = cy - 2;
  const endY = tRect ? Math.max(90, tRect.top + Math.min(tRect.height, 130) / 2 - 2) : window.innerHeight - 140;
  const endX = tRect ? tRect.left + tRect.width / 2 : cx;
  const endW = tRect ? Math.max(180, Math.min(tRect.width * 0.92, lineW)) : lineW * 0.8;

  // ---- PHASE 2 — SHRINK: the modal collapses into the line...
  const shrink = card
    .animate(
      [
        { transform: "scale(1)", opacity: 1, borderRadius: "24px" },
        {
          transform: `scale(${Math.max(0.2, lineW / rect.width)}, 0.004)`,
          opacity: 0.9,
          borderRadius: "999px",
        },
        { transform: `scale(${Math.max(0.15, lineW / rect.width)}, 0.002)`, opacity: 0 },
      ],
      { duration: 380, delay: 60, easing: "cubic-bezier(0.55, 0, 0.55, 0.2)", fill: "forwards" }
    )
    .finished.catch(() => undefined);

  // ...and the line fades in where the modal used to be.
  const appear = line
    .animate([{ opacity: 0, transform: "scaleX(0.4)" }, { opacity: 1, transform: "scaleX(1)" }], {
      duration: 300,
      delay: 200,
      easing: "ease-out",
      fill: "forwards",
    })
    .finished.catch(() => undefined);

  await Promise.all([shrink, appear]);
  line.style.top = `${startY}px`;

  // ---- PHASE 3 — LEAD: the glowing line travels down into the chat feed.
  try {
    await line.animate(
      [
        { transform: "translate(0, 0) scaleX(1)", opacity: 1 },
        {
          transform: `translate(${(endX - cx) * 0.6}px, ${(endY - startY) * 0.7}px) scaleX(0.9)`,
          opacity: 1,
          offset: 0.7,
        },
        {
          transform: `translate(${endX - cx}px, ${endY - startY}px) scaleX(${endW / lineW})`,
          opacity: 0.95,
        },
      ],
      { duration: 520, easing: "cubic-bezier(0.45, 0, 0.25, 1)", fill: "forwards" }
    ).finished;
  } catch {
    /* travel optional — jump to the merge below */
  }

  // ---- PHASE 4 — MERGE: the line expands and dissolves INTO the document
  // card (the card itself pops + flashes via the Highlight & Pop system).
  try {
    await line.animate(
      [{ opacity: 0.95 }, { opacity: 0.5, transform: `scaleX(${(endW / lineW) * 1.15})` }, { opacity: 0 }],
      { duration: 240, easing: "ease-in", fill: "forwards" }
    ).finished;
  } catch {
    /* fade optional */
  }
  line.remove();

  if (target) {
    try {
      target.animate(
        [{ boxShadow: "0 0 0 0 rgba(16,185,129,0)" }, { boxShadow: "0 0 0 3px rgba(16,185,129,0.45)" }, { boxShadow: "0 0 0 0 rgba(16,185,129,0)" }],
        { duration: 620, easing: "ease-out" }
      );
    } catch {
      /* pulse optional */
    }
  }
  opts?.onMerged?.();
}
