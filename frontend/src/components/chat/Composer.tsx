"use client";

import { useEffect, useRef } from "react";
import { Camera, ImagePlus, Send } from "@/components/icons";

/**
 * Composer — the ONE input of the app. Clean and quiet: the attach and
 * camera controls live INSIDE the input shell, and there is exactly ONE
 * trailing action — the send arrow (black the moment there is something to
 * send, quiet when not). Enter sends; Shift+Enter breaks a line. The camera
 * button inverts to solid black when the agent asks for a photo. Muted
 * monochrome throughout.
 *
 * THE PASTE DOOR (#96, user mandate: "give the prompt bar the ability to
 * copy and paste images, pdfs and other stuffs"): files pasted from the
 * clipboard (a screenshot copied to the clipboard, a PDF copied from the
 * desktop, a photo copied from WhatsApp Web) land in the SAME attachment
 * tray the paperclip feeds — one validator, zero separate paths. A paste
 * with no files stays native text paste and is never intercepted.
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
 * THE ONE VOICE DOOR (#81, user mandate: "the whole screen should have
 * only a single button with quill speaking icon and no call or mic icon,
 * use only call system remove voice msg"): the composer carries NO voice
 * controls at all — the phone coin and the dictation mic are gone. The
 * only voice in the app is the floating Quill call bubble that hovers
 * above this bar (QuillCall, rendered by the page).
 */

export default function Composer({
  value,
  onChange,
  onSend,
  sending,
  suggestCamera,
  onOpenCamera,
  onAttach,
  onPasteFiles,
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
  /** Files pasted into the textarea (#96) — the SAME validator the
   *  paperclip uses runs on them caller-side. */
  onPasteFiles?: (files: File[]) => void;
  disabled?: boolean;
  /** Pending PDF attachments — an attachment alone is sendable. */
  hasAttachments?: boolean;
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
          onPaste={(e) => {
            // THE PASTE DOOR (#96): clipboard FILES land in the attachment
            // tray (the same validator as the paperclip); a text-only paste
            // stays native and is never intercepted.
            const files = Array.from(e.clipboardData?.files || []);
            if (files.length && onPasteFiles && !disabled && !sending) {
              e.preventDefault();
              onPasteFiles(files);
            }
          }}
          rows={1}
          placeholder="Kya banana hai?"
          className="flex-1 min-w-0 resize-none bg-transparent pl-4 pr-1 py-2.5 text-[15px] leading-snug placeholder:text-zinc-400 focus:outline-none max-h-[104px] overflow-y-auto"
          aria-label="Quill ko message likhein"
        />

        {/* The quiet tools, inside the shell — photos and PDFs without
            crowding the row (they only appear, never shout). NO mic, NO
            phone (#81): the one voice door is the floating Quill bubble
            above this bar. */}
        <div className="flex items-center shrink-0 pr-1.5 gap-0.5">
          <input
            ref={galleryRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf,.txt,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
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
            title="Photo, PDF ya document (.txt/.docx) attach karein"
            aria-label="Photo, PDF ya document (.txt/.docx) attach karein"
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
