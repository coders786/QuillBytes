"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Mic } from "lucide-react";
import { useDictation } from "@/hooks/useDictation";

/**
 * The floating prompt bar — one auto-growing textarea, push-to-talk voice
 * (Web Speech API; hidden entirely where the browser doesn't support it)
 * and a round near-black send button. Enter sends, Shift+Enter adds a line.
 * Respects the iOS safe area.
 */
export default function PromptBar({
  onSend,
  sending,
}: {
  onSend: (text: string) => void;
  sending: boolean;
}) {
  const [value, setValue] = useState("");
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  // Voice: final transcripts append to whatever is already typed; interim
  // words show as a live muted line above the bar while listening.
  const dictation = useDictation(
    useCallback((text: string) => {
      setValue((v) => (v ? `${v} ${text}`.trim() : text));
    }, [])
  );

  // Auto-grow the textarea, capped at 40vh.
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = Math.round(window.innerHeight * 0.4);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  }, [value]);

  const canSend = value.trim().length > 0 && !sending;

  function submit() {
    const text = value.trim();
    if (!text || sending) return;
    if (dictation.listening) dictation.stop();
    setValue("");
    onSend(text);
  }

  const voiceLine =
    dictation.listening || dictation.lastError
      ? dictation.listening
        ? dictation.interim || "Listening…"
        : dictation.lastError
      : null;

  return (
    <div className="px-4 pt-2 pb-[env(safe-area-inset-bottom)]">
      {voiceLine && (
        <p
          aria-live="polite"
          className="max-w-3xl mx-auto w-full px-2 pb-1.5 text-xs text-[#71717A] truncate animate-fade-up"
        >
          {voiceLine}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="sd-prompt max-w-3xl mx-auto flex items-end gap-1.5 bg-white border border-[#E4E4E7] rounded-3xl shadow-sm pl-4 pr-2 py-2"
      >
        <label htmlFor="sd-chat-input" className="sr-only">
          Type a message
        </label>
        <textarea
          id="sd-chat-input"
          ref={taRef}
          rows={1}
          dir="auto"
          value={value}
          disabled={sending}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="Type a message…"
          aria-label="Type a message"
          className="flex-1 resize-none bg-transparent text-sm leading-6 text-[#18181B] placeholder:text-[#A1A1AA] outline-none max-h-[40vh] overflow-y-auto py-1.5 disabled:opacity-60"
        />
        {dictation.supported && (
          <button
            type="button"
            onClick={dictation.toggle}
            aria-pressed={dictation.listening}
            title={dictation.listening ? "Stop voice input" : "Voice input"}
            aria-label={dictation.listening ? "Stop voice input" : "Start voice input"}
            className={`w-8 h-8 mb-0.5 shrink-0 rounded-full flex items-center justify-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/20 ${
              dictation.listening
                ? "bg-[#18181B] text-white animate-pulse"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            <Mic className="w-4 h-4" />
          </button>
        )}
        <button
          type="submit"
          disabled={!canSend}
          aria-label="Send message"
          className={`w-8 h-8 mb-0.5 shrink-0 rounded-full bg-[#18181B] text-white flex items-center justify-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/20 ${
            canSend || sending
              ? "opacity-100 scale-100"
              : "opacity-0 scale-90 pointer-events-none"
          }`}
        >
          {sending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <ArrowUp className="w-4 h-4" />
          )}
        </button>
      </form>
    </div>
  );
}
