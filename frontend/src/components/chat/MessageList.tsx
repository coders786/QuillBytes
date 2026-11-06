"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import type { ComposeChatMessage, ComposeIntake } from "@/lib/api";
import MessageBubble from "./MessageBubble";
import IntakeDots from "./IntakeDots";
import TypingIndicator from "./TypingIndicator";

export interface PendingMessage {
  text: string;
  imageDataUrl?: string;
}

/**
 * The scrollable transcript. Owns nothing but the auto-scroll: messages come
 * from the session state, the optimistic bubble + typing dots come from the
 * in-flight send, and the paper card is passed in as a trailing slot.
 */
export default function MessageList({
  messages,
  pending = null,
  intake = null,
  showIntake = false,
  afterMessages = null,
}: {
  messages: ComposeChatMessage[];
  /** Optimistic teacher bubble for the in-flight send (null = none). */
  pending?: PendingMessage | null;
  intake?: ComposeIntake | null;
  /** Show the intake dots (details still being gathered, no paper yet). */
  showIntake?: boolean;
  /** Rendered after the last message — the paper preview card. */
  afterMessages?: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending, intake, afterMessages]);

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto sd-chat-scroll">
      <div className="max-w-3xl mx-auto w-full px-4 py-6 space-y-4">
        {messages.map((m, i) => (
          <MessageBubble key={i} role={m.role} text={m.text} meta={m.meta} />
        ))}
        {showIntake && <IntakeDots intake={intake} />}
        {pending && (
          <MessageBubble
            role="teacher"
            text={pending.text}
            meta={pending.imageDataUrl ? { image_data_url: pending.imageDataUrl } : null}
            optimistic
          />
        )}
        {pending && <TypingIndicator />}
        {afterMessages}
      </div>
    </div>
  );
}
