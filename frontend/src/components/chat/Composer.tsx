"use client";

import { useEffect, useRef } from "react";
import { Camera, ImagePlus, Phone, Send } from "@/components/icons";
import VoiceMic from "./VoiceMic";
import type { VoiceCommand } from "@/lib/voice";

/**
 * Composer — the ONE input of the app. Clean and quiet: the attach and
 * camera controls live INSIDE the input shell, and there is exactly ONE
 * trailing action — the send arrow (black the moment there is something to
 * send, quiet when not). Enter sends; Shift+Enter breaks a line. The camera
 * button inverts to solid black when the agent asks for a photo. Muted
 * monochrome throughout.
 *
 * SETTINGS LEFT THE COMPOSER (#55): the gear that lived here for one
 * build moved to the SIDEBAR'S BOTTOM — the copied ChatGPT door ("tap
 * your name at the bottom of the left sidebar"). The composer keeps its
 * one job: the message + the tools of the message.
 *
 * THE HEIGHT LAW (user mandate: "why is the prompt box so big"): the box is
 * ONE line whenever the value is empty — the inline grow-height is CLEARED,
 * never allowed to latch a stale measurement; it grows only with real
 * content, capped, and shrinks back the moment the message clears.
 *
 * THE UNIVERSAL VOICE (#73, fresh numbered order reopening what #64
 * retired): the mic rides INSIDE the shell between attach and camera —
 * tap, speak, the words land in THIS textarea (dictation is typing, not
 * sending — Send stays the teacher's decision, the #46 mandate).
 */

export default function Composer({
  value,
  onChange,
  onSend,
  sending,
  suggestCamera,
  onOpenCamera,
  onAttach,
  disabled,
  hasAttachments,
  onVoiceCommand,
  voiceMedium,
  onStartCall,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  suggestCamera: boolean;
  onOpenCamera: () => void;
  onAttach: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  /** Pending PDF attachments — an attachment alone is sendable. */
  hasAttachments?: boolean;
  /** #73: an exact-match spoken command — the page executes the function. */
  onVoiceCommand?: (cmd: VoiceCommand) => void;
  /** #72's medium answer drives the starting tongue. */
  voiceMedium?: string | null;
  /** #80: THE CALL — opens the Golu call screen (Gemini live voice). */
  onStartCall?: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const typing = value.trim().length > 0 || !!hasAttachments;
  const canSend = !disabled && !sending && typing;

  /** THE GROW-WITH-CONTENT LAW — runs whenever the value changes, from any
   *  source (keystroke, prefill). Empty = exactly one line (the inline
   *  height is REMOVED so no stale measurement can ever latch a tall empty
   *  box); typed content grows to its height up to the cap and shrinks back
   *  when the message clears. */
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
          className="flex-1 min-w-0 resize-none bg-transparent pl-4 pr-1 py-2.5 text-[15px] leading-snug placeholder:text-zinc-400 focus:outline-none max-h-[104px] overflow-y-auto"
          aria-label="Golu ko message likhein"
        />

        {/* The quiet tools, inside the shell — photos and PDFs without
            crowding the row (they only appear, never shout). The MIC rides
            here too (#77): same 40px coin, red while it listens, and it
            actually WORKS now — the clip goes to our own backend. */}
        <div className="flex items-center shrink-0 pr-1.5 gap-0.5">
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
          {/* THE CALL (#80): Golu as a phone call — press it and the whole
              screen becomes a live conversation: Golu speaks, listens,
              both sides captioned, hang up any time. The mic beside it
              stays the quick voice-note → text. */}
          {onStartCall && (
            <button
              type="button"
              onClick={onStartCall}
              disabled={sending || disabled}
              className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-emerald-600 hover:bg-emerald-50 disabled:opacity-40 transition"
              title="Golu se baat karein — call lagayein"
              aria-label="Golu se baat karein — call lagayein"
            >
              <Phone className="w-[18px] h-[18px]" />
            </button>
          )}
          {/* THE UNIVERSAL MIC (#73): dictation lands in the textarea;
              exact-match commands ("bhej do", "naya chat", "madad",
              "settings kholen") call the app's functions instead. */}
          <VoiceMic
            shape="composer"
            medium={voiceMedium}
            disabled={sending || disabled}
            labelHint="message mein"
            onFinal={(t) => {
              // dictation APPENDS to what the teacher already typed — the
              // mic must never silently erase their words
              onChange(value ? `${value.replace(/\s+$/, "")} ${t}` : t);
            }}
            onCommand={onVoiceCommand}
          />
        </div>
      </div>

      {/* THE one action — send. Black the moment there is something to send;
          a quiet coin when not. */}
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
