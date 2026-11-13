"use client";

import { useRef } from "react";
import { Camera, ImagePlus, Loader2, Mic, Send, Square } from "lucide-react";
import type { UseDictation } from "@/hooks/useDictation";

/**
 * Composer — the ONE input of the app. Text, camera, gallery, PDFs, voice.
 * Enter sends; Shift+Enter breaks a line. Every control is a ≥44px touch
 * target. The camera button is always available (the teacher can send a
 * photo unprompted) and inverts to solid black when the agent asks for
 * one. The attach button takes photos AND PDFs (the pdf-manipulation
 * skills' input). Muted monochrome throughout.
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
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const canSend = !disabled && !sending && (value.trim().length > 0 || !!hasAttachments);

  return (
    <div className="flex items-end gap-1.5">
      {/* Gallery / PDF attach */}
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
        className="w-12 h-12 shrink-0 rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 disabled:opacity-40 transition"
        title="Attach a photo or PDF files"
        aria-label="Attach a photo or PDF files"
      >
        <ImagePlus className="w-5 h-5" />
      </button>

      {/* Camera */}
      <button
        type="button"
        onClick={onOpenCamera}
        disabled={sending || disabled}
        className={`w-12 h-12 shrink-0 rounded-xl flex items-center justify-center transition disabled:opacity-40 ${
          suggestCamera
            ? "bg-zinc-900 text-white shadow-md animate-pulse-soft"
            : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
        }`}
        title={suggestCamera ? "The AI asked for a photo — open the camera" : "Take a photo"}
        aria-label="Take a photo"
      >
        <Camera className="w-5 h-5" />
      </button>

      {/* Textarea */}
      <div className="flex-1 min-w-0 rounded-2xl border border-zinc-300 bg-white focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-900/10 transition">
        <textarea
          id="composer-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) onSend();
            }
          }}
          rows={1}
          placeholder="Boliye — kya banana hai…"
          className="w-full resize-none bg-transparent px-3.5 py-3.5 text-[16px] leading-snug placeholder:text-zinc-400 focus:outline-none max-h-40 min-h-[52px]"
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = "auto";
            el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
          }}
          aria-label="Message the paper companion"
        />
      </div>

      {/* Dictation — MediaRecorder + backend ASR (works on every browser,
          understands Urdu/Sindhi/English). busy = the transcription hop. */}
      {dictation.supported && (
        <button
          type="button"
          onClick={dictation.toggle}
          disabled={sending || disabled || dictation.busy}
          className={`w-12 h-12 shrink-0 rounded-xl flex items-center justify-center transition disabled:opacity-40 ${
            dictation.listening
              ? "bg-red-600 text-white shadow-md"
              : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
          }`}
          title={
            dictation.listening
              ? "Stop — rok kar bhejein"
              : dictation.busy
              ? "Listening…"
              : "Dictate your message — boliye"
          }
          aria-label={
            dictation.listening
              ? "Stop dictation"
              : dictation.busy
              ? "Transcribing your recording"
              : "Dictate your message"
          }
        >
          {dictation.listening ? (
            <Square className="w-4 h-4" />
          ) : dictation.busy ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Mic className="w-5 h-5" />
          )}
        </button>
      )}

      {/* Send */}
      <button
        type="button"
        onClick={onSend}
        disabled={!canSend}
        className="w-12 h-12 shrink-0 rounded-xl flex items-center justify-center bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-30 transition shadow-sm"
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
