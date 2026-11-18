"use client";

import { useEffect, useRef } from "react";
import { Camera, ImagePlus, Send, Settings } from "lucide-react";
import GoluVoiceIcon from "@/components/chat/GoluVoiceIcon";

/**
 * Composer — the ONE input of the app. Clean and quiet: the speak, attach
 * and camera controls live INSIDE the input shell, and there is exactly ONE
 * trailing action — the send arrow (black the moment there is something to
 * send, quiet when not). Enter sends; Shift+Enter breaks a line. The camera
 * button inverts to solid black when the agent asks for a photo. Muted
 * monochrome throughout.
 *
 * THE SPEAK TOGGLE (overhaul mandate #4 — hands-free): the Golu voice mark
 * on the LEFT no longer opens a recording — it TOGGLES the continuous
 * hands-free session. On = solid black (Golu is listening; speaking is
 * just talking, VAD does the rest, barge-in included); tap again to end.
 * No push-to-talk, no Done button, no states to manage.
 *
 * SETTINGS LIVES HERE (#54 — "move the settings button to chat window"):
 * the gear sits in the composer's quiet tool cluster — the one surface
 * that is ALWAYS on screen with the teacher's thumbs on it. The header
 * row lost it (a 36px target fighting Saved + New for a phone thumb); the
 * chat window keeps it one tap from the typing hands.
 *
 * THE HEIGHT LAW (user mandate: "why is the prompt box so big"): the box is
 * ONE line whenever the value is empty — the inline grow-height is CLEARED,
 * never allowed to latch a stale measurement; it grows only with real
 * content, capped, and shrinks back the moment the message clears.
 */

export default function Composer({
  value,
  onChange,
  onSend,
  sending,
  suggestCamera,
  onOpenCamera,
  onAttach,
  onSpeak,
  onOpenSettings,
  disabled,
  hasAttachments,
  voiceActive,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  suggestCamera: boolean;
  onOpenCamera: () => void;
  onAttach: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /** Toggle the hands-free voice session — available at ANY time. */
  onSpeak: () => void;
  /** #54: settings opened from the chat window's own composer. */
  onOpenSettings: () => void;
  disabled?: boolean;
  /** Pending PDF attachments — an attachment alone is sendable. */
  hasAttachments?: boolean;
  /** The hands-free session is live — the mark holds the line open. */
  voiceActive?: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const typing = value.trim().length > 0 || !!hasAttachments;
  const canSend = !disabled && !sending && typing;

  /** THE GROW-WITH-CONTENT LAW — runs whenever the value changes, from any
   *  source (keystroke, prefill, voice transcription). Empty = exactly one
   *  line (the inline height is REMOVED so no stale measurement can ever
     *  latch a tall empty box); typed content grows to its height up to the
   *  cap and shrinks back when the message clears. */
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!value.trim()) {
      el.style.height = ""; // the CSS one-line box — always, forever
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [value]);

  return (
    <div className="flex items-end gap-2">
      <div className="flex-1 min-w-0 flex items-end rounded-[20px] border border-zinc-300 bg-white focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-900/10 transition sd-prompt">
        {/* THE HANDS-FREE TOGGLE — Golu's own voice mark, permanently on
            the left; solid black while the session lives (he is listening
            right now — talking is enough, barge-in included). */}
        <button
          type="button"
          onClick={onSpeak}
          disabled={disabled}
          className={`ml-1 self-center w-9 h-9 shrink-0 rounded-full flex items-center justify-center transition disabled:opacity-40 ${
            voiceActive
              ? "bg-zinc-900 text-white shadow-sm"
              : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
          }`}
          id="composer-voice-btn"
          title={
            voiceActive
              ? "Voice chalu hai — band karne ke liye tap karein"
              : "Hands-free bolein — Golu sunta aur jawab deta hai"
          }
          aria-label={
            voiceActive
              ? "Hands-free session band karein"
              : "Hands-free session shuru karein"
          }
          aria-pressed={voiceActive}
        >
          <GoluVoiceIcon className="w-[19px] h-[19px]" />
        </button>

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
          placeholder={voiceActive ? "Yahan bhi likh sakte hain — Golu sun raha hai" : "Kya banana hai?"}
          className="flex-1 min-w-0 resize-none bg-transparent pl-1.5 pr-1 py-2.5 text-[15px] leading-snug placeholder:text-zinc-400 focus:outline-none max-h-[104px] overflow-y-auto"
          aria-label="Golu ko message likhein"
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
            title="Photo ya PDF attach karein"
            aria-label="Photo ya PDF attach karein"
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
            title={suggestCamera ? "AI ne photo mangi — camera kholein" : "Photo lein"}
            aria-label="Photo lein"
          >
            <Camera className="w-[18px] h-[18px]" />
          </button>
          {/* SETTINGS (#54) — the chat window's own door to profile, login
              and the AI key: thumb zone, always on screen, never scrolled
              away with the transcript. A hair of visual separation marks it
              as the app's door, not a message tool. */}
          <span aria-hidden className="w-px h-5 bg-zinc-200 mx-0.5" />
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Settings — profile, login aur apni AI key"
            aria-label="Settings kholein — profile aur aap ki apni Gemini key"
          >
            <Settings className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>

      {/* THE one action — send. Black the moment there is something to send;
          a quiet coin when not. The mic never lives here (it lives on the
          left, always). */}
      <button
        type="button"
        onClick={onSend}
        disabled={!canSend}
        className={`w-[46px] h-[46px] shrink-0 rounded-full flex items-center justify-center transition-all duration-200 ${
          canSend
            ? "bg-zinc-900 text-white hover:bg-zinc-700 active:scale-95 shadow-sm"
            : "bg-white border border-zinc-300 text-zinc-300 shadow-sm"
        }`}
        title="Send"
        aria-label="Send message"
      >
        {sending ? (
          <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
        ) : (
          <Send className="w-5 h-5" />
        )}
      </button>
    </div>
  );
}
