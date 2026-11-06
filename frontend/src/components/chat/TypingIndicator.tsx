/** Assistant-side typing indicator — three zinc dots pulsing softly,
 *  staggered. Sits where the assistant's reply will appear. */
export default function TypingIndicator() {
  return (
    <div className="flex items-start gap-3 animate-fade-up" aria-live="polite">
      <span
        aria-hidden="true"
        className="w-5 h-5 rounded-full bg-[#FAFAFA] border border-[#E4E4E7] flex items-center justify-center text-[10px] font-semibold text-[#71717A] shrink-0 mt-0.5"
      >
        S
      </span>
      <div className="flex items-center gap-1 pt-2" aria-hidden="true">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="w-1.5 h-1.5 rounded-full bg-[#A1A1AA] animate-pulse-soft"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
      <span className="sr-only">Thinking…</span>
    </div>
  );
}
