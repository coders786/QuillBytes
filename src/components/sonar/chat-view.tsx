"use client";

import { useEffect, useRef, useState } from "react";
import {
  SendHorizontal,
  FileText,
  FilePlus2,
  PenLine,
  GraduationCap,
  BookOpen,
  StickyNote,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isRtlText, PAPER_TEMPLATES } from "@/lib/sonar/templates";
import type { DocMeta, SonarThread } from "@/lib/sonar/types";

const KIND_ICON: Record<string, typeof FileText> = {
  paper: FileText,
  worksheet: PenLine,
  letter: BookOpen,
  notes: StickyNote,
};

const SUGGESTIONS = [
  "Class 7 Science ka test paper banao — chapter 2, 10 marks",
  "1 din ki chutti ki application likho",
  "Photosynthesis ke short notes banao",
];

export type TurnActivity = { tool: string; summary: string; ok: boolean; at: string };

export function ChatView({
  thread,
  sending,
  onSend,
  onOpenDoc,
  onNewChat,
  templateAsk,
  onPickTemplate,
  turnActivity,
}: {
  thread: SonarThread | null;
  sending: boolean;
  onSend: (text: string) => void;
  onOpenDoc: (id: string) => void;
  onNewChat: () => void;
  templateAsk: { request: string } | null;
  onPickTemplate: (templateId: string) => void;
  /** The last turn's honest pipeline trace (research/planning/calculations). */
  turnActivity: TurnActivity[] | null;
}) {
  const [draft, setDraft] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messages = thread?.messages ?? [];
  const empty = messages.length === 0 && !sending;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, sending]);

  const submit = () => {
    const t = draft.trim();
    if (!t || sending) return;
    setDraft("");
    onSend(t);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* thread */}
      <div className="min-h-0 flex-1 overflow-y-auto live-scroll px-4 py-4">
        <div className="mx-auto max-w-xl space-y-4">
          {empty && (
            <div className="space-y-4 pt-6 text-center">
              <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600">
                <GraduationCap className="h-8 w-8 text-white" aria-hidden />
              </span>
              <div>
                <h2 className="text-xl font-bold">Assalam-o-Alaikum!</h2>
                <p className="mt-1 text-[15px] text-muted-foreground">
                  Main Golu hoon. Boliye ya likhiye — test paper, application,
                  notes — foran tayyar.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => onSend(s)}
                    className="rounded-full border bg-card px-4 py-2.5 text-sm font-medium transition hover:bg-accent"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            const doc =
              m.documentId
                ? (thread?.documents ?? []).find((d) => d.id === m.documentId)
                : undefined;
            const rtl = isRtlText(m.content);
            return (
              <div
                key={m.id}
                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div className="max-w-[88%] space-y-2">
                  <div
                    dir={rtl ? "rtl" : "ltr"}
                    className={`whitespace-pre-wrap rounded-2xl px-4 py-3 text-[17px] leading-relaxed md:text-base ${
                      rtl ? "font-urdu text-right" : ""
                    } ${
                      m.role === "user"
                        ? "rounded-br-sm bg-neutral-900 text-white"
                        : "rounded-bl-sm border bg-card"
                    }`}
                  >
                    {m.content}
                    {m.source === "voice" && (
                      <span
                        className="ml-2 inline-block align-middle text-[11px] uppercase tracking-wide opacity-80"
                        title="Bolkar kaha gaya"
                      >
                        awaz
                      </span>
                    )}
                  </div>
                  {doc && (
                    <button
                      onClick={() => onOpenDoc(doc.id)}
                      className="flex w-full items-center gap-3 rounded-xl border-2 border-emerald-600/40 bg-emerald-50 px-4 py-3 text-left transition hover:border-emerald-600"
                      aria-label={`Paper kholein: ${doc.title}`}
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-600">
                        {(() => {
                          const CardIcon = KIND_ICON[doc.kind] ?? FileText;
                          return <CardIcon className="h-5 w-5 text-white" aria-hidden />;
                        })()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">
                          {doc.title}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {doc.kind} · v{doc.version} · tap karke kholein
                        </span>
                      </span>
                      <FilePlus2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex justify-start">
              <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm border bg-card px-4 py-3 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Golu kaam kar raha hai... (research, planning, calculations)
              </div>
            </div>
          )}

          {/* THE HONEST PIPELINE RAIL — the last turn's real stages:
              web research, planning, calculations, validation. */}
          {turnActivity && turnActivity.length > 0 && !sending && (
            <section
              aria-label="Golu ne kya kiya"
              className="rounded-xl border bg-muted/40 px-4 py-3"
              data-testid="pipeline-rail"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Golu ne kya kiya — asli steps
              </p>
              <ul className="mt-2 space-y-1.5">
                {turnActivity.slice(0, 10).map((a, i) => (
                  <li key={`${a.tool}-${i}`} className="flex items-start gap-2 text-[13px]">
                    <span
                      className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${
                        a.ok ? "bg-emerald-600" : "bg-amber-500"
                      }`}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 text-foreground/90">{a.summary}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* THE TEMPLATE DOOR — chips Golu opens when the teacher's paper
              needs a layout choice. Tap one and the paper gets made. */}
          {templateAsk && !sending && (
            <div
              className="rounded-2xl border-2 border-emerald-600/40 bg-emerald-50 p-4"
              role="group"
              aria-label="Paper template ki choice"
            >
              <p className="text-[15px] font-semibold text-emerald-900">
                Kaunsa template chahiye?
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Ek chip dabayein — foran wahin bana dega.
              </p>
              <div className="mt-3 grid gap-2">
                {PAPER_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => onPickTemplate(t.id)}
                    disabled={sending}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl border bg-card px-4 py-2.5 text-left transition hover:border-emerald-600 hover:bg-accent disabled:opacity-50"
                    aria-label={`Template chunein: ${t.label}`}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600">
                      <FileText className="h-4 w-4 text-white" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold">
                        {t.label}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {t.desc}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* composer */}
      <div className="border-t bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto flex max-w-xl items-center gap-2">
          <Button
            variant="outline"
            size="lg"
            onClick={onNewChat}
            disabled={sending}
            aria-label="Naya chat shuru karein"
            className="min-h-12 shrink-0 px-4 font-semibold"
          >
            Naya
          </Button>
          <form
            className="flex min-w-0 flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Kya banana hai? Likhein ya Golu Live se bolein..."
              className="min-h-12 flex-1 text-base"
              aria-label="Apna message likhein"
            />
            <Button
              type="submit"
              size="lg"
              disabled={sending || !draft.trim()}
              aria-label="Bhejein"
              className="min-h-12 min-w-12 shrink-0 px-4"
            >
              <SendHorizontal className="h-5 w-5" aria-hidden />
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}

export function docIconFor(kind: string) {
  return KIND_ICON[kind] ?? FileText;
}

export type { DocMeta };
