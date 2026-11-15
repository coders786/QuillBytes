"use client";

/**
 * GoluVoiceIcon — THE SPEAK MARK (user mandate: "add any time mic speak
 * button, use a different and unique icon").
 *
 * NOT a microphone. Golu himself, mid-utterance: the little ink blob with
 * two sound arcs drifting off him — the app's own mascot turned into an
 * icon, so "speak" reads as Golu, everywhere it appears (composer, hero).
 * CurrentColor throughout; crisp at 16px, calm at 24px.
 */

export default function GoluVoiceIcon({
  className,
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {/* Golu — the slightly lopsided ink droplet, leaning into the voice */}
      <path
        d="M9.9 21.2c-3.7 0-6.1-2.8-6.1-6.5 0-4.9 3.6-11.2 7.6-11.2 3.4 0 5.3 3 5.3 6.9 0 5.7-3 10.8-6.8 10.8Z"
        fill="currentColor"
      />
      {/* the voice — two arcs drifting off his shoulder */}
      <path
        d="M18.6 8.4a4.3 4.3 0 0 1 0 7.2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M21.2 5.9a8.1 8.1 0 0 1 0 12.2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
