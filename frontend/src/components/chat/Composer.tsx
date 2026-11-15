"use client";

import { useEffect, useRef } from "react";
import { Camera, ImagePlus, Loader2, Mic, Send, Square } from "lucide-react";
import type { UseDictation } from "@/hooks/useDictation";

/**
 * Composer — the ONE input of the app. Clean and quiet: the attach and
 * camera controls live INSIDE the input shell, and there is exactly ONE
 * trailing action button — the mic while the input is empty (voice-first),
 * the send arrow the moment the teacher types or attaches. Enter sends;
 * Shift+Enter breaks a line. The camera button inverts to solid black when
 * the agent asks for a photo. Muted monochrome throughout.
 *
 * MOBILE FIX (found live on a phone): the box grew only on real typing
 * (onInput) — text placed programmatically (the essentials prefill, voice
 * transcription) left the textarea at its one-line height and CLIPPED the
 * words mid-line. The height now reacts to the VALUE itself, whatever put
 * it there, and the placeholder is short enough to never wrap on a phone.
 */
export default function Composer({
  value,
  onChange,
  onSend,
  sending,
  suggestCamera,
  onOpenCamera,
  onAttach,
  dictation,
  disabled,
  hasAttachments,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  suggestCamera: boolean;
  onOpenCamera: () => void;
  onAttach: (e: React.ChangeEvent<HTMLInputElement>) => void;
  dictation: UseDictation;
  disabled?: boolean;
  /** Pending PDF attachments — an attachment alone is sendable. */
  hasAttachments?: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const typing = value.trim().length > 0 || !!hasAttachments;
  const canSend = !disabled && !sending && typing;

  /** THE GROW-WITH-CONTENT EFFECT — runs whenever the value changes, from
   *  any source (keystroke, prefill, dictation). One line at rest; grows to
   *  the content up to the cap; shrinks back when the message clears. */
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [value]);

  /** The ONE trailing control: mic when idle, stop while recording, send
   *  the moment there is something to send. The mic NEVER lingers under
   *  the teacher's fingers while they type (user mandate). */
  const showMic = !typing && !sending && dictation.supported;
  const showStop = dictation.listening || dictation.busy;

  return (
    <div className="flex items-end gap-2">
      <div className="flex-1 min-w-0 flex items-end rounded-[22px] border border-zinc-300 bg-white focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-900/10 transition sd-prompt">
        <textarea
          id="composer-input"
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) onSend();
            }
          }}
          rows={1}
          placeholder="Kya banana hai?"
          className="flex-1 min-w-0 resize-none bg-transparent pl-3.5 pr-1 py-3 text-[16px] leading-snug placeholder:text-zinc-400 focus:outline-none max-h-[140px] overflow-y-auto"
          aria-label="Message the paper companion"
        />

        {/* The quiet tools, inside the shell — photos and PDFs without
            crowding the row (they only appear, never shout). */}
        <div className="flex items-center shrink-0 pr-1 pb-1 gap-0.5">
          <input
            ref={galleryRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            multiple
            onChange={onAttach}
            className="hidden"
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => galleryRef.current?.click()}
            disabled={sending || disabled}
            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 disabled:opacity-40 transition"
            title="Attach a photo or PDF files"
            aria-label="Attach a photo or PDF files"
          >
            <ImagePlus className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={onOpenCamera}
            disabled={sending || disabled}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition disabled:opacity-40 ${
              suggestCamera
                ? "bg-zinc-900 text-white shadow-md animate-pulse-soft"
                : "text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
            }`}
            title={suggestCamera ? "The AI asked for a photo — open the camera" : "Take a photo"}
            aria-label="Take a photo"
          >
            <Camera className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>

      {/* THE one action button — a calm swap, never a crowded row.
          MOBILE SCALE (research pass): 46px — inside the 40-48dp chat FAB
          band (WhatsApp 48, Telegram 48); the old 52 read as a floating
          island next to the slimmer input. */}
      <button
        type="button"
        onClick={showMic ? dictation.toggle : onSend}
        disabled={disabled || (sending && !showStop)}
        className={`w-[46px] h-[46px] shrink-0 rounded-full flex items-center justify-center transition-all duration-200 ${
          showMic
            ? dictation.listening
              ? "bg-red-600 text-white shadow-md"
              : "bg-white border border-zinc-300 text-zinc-500 hover:text-zinc-900 hover:border-zinc-500 shadow-sm"
            : canSend
            ? "bg-zinc-900 text-white hover:bg-zinc-700 active:scale-95 shadow-sm"
            : "bg-white border border-zinc-300 text-zinc-400 shadow-sm"
        } ${showStop ? "!bg-red-600 !border-red-600 !text-white shadow-md" : ""}`}
        title={
          showStop
            ? "Stop — rok kar bhejein"
            : showMic
            ? "Dictate your message — boliye"
            : "Send"
        }
        aria-label={
          showStop
            ? dictation.busy
              ? "Transcribing your recording"
              : "Stop dictation"
            : showMic
            ? "Dictate your message"
            : "Send message"
        }
      >
        {showStop ? (
          dictation.busy ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Square className="w-4 h-4" />
          )
        ) : showMic ? (
          <Mic className="w-5 h-5" />
        ) : sending ? (
          <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
        ) : (
          <Send className="w-5 h-5" />
        )}
      </button>
    </div>
  );
}
