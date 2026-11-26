"use client";

import { useCallback, useEffect, useState } from "react";
import {
  X,
  Mic,
  Ear,
  Eye,
  List,
  BookOpen,
  MessageSquarePlus,
  Search,
  FilePlus2,
  FileText,
  FilePen,
  SquareArrowOutUpRight,
  Wrench,
  SendHorizontal,
  Activity,
  ArrowUp,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Orb, PhaseLabel } from "@/components/sonar/orb";
import { useSonarLive, type ClientAction } from "@/hooks/use-sonar-live";
import { isRtlText } from "@/lib/sonar/templates";

const TOOL_ICON: Record<string, typeof Eye> = {
  look_around: Eye,
  list_chats: List,
  read_chat: BookOpen,
  write_to_chat: MessageSquarePlus,
  search_all: Search,
  create_document: FilePlus2,
  read_document: FileText,
  edit_document: FilePen,
  open_chat: SquareArrowOutUpRight,
  open_document: SquareArrowOutUpRight,
  web_search_research: Search,
  pipeline_research: Search,
  pipeline_constraints: List,
  pipeline_pool: BookOpen,
  pipeline_scoring: Activity,
  pipeline_assembly: FileText,
  pipeline_validation: Eye,
};

type UpgradeEvent = {
  id: string;
  tool: string;
  summary: string;
  createdAt: string;
};

export function LivePanel({
  open,
  onClose,
  conversationId,
  onClientActions,
  onTurnComplete,
  onConversationCreated,
}: {
  open: boolean;
  onClose: () => void;
  conversationId: string | null;
  onClientActions?: (actions: ClientAction[]) => void;
  onTurnComplete?: () => void;
  onConversationCreated?: (id: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [upgrades, setUpgrades] = useState<UpgradeEvent[]>([]);

  const loadUpgrades = useCallback(async () => {
    try {
      const res = await fetch("/api/agent/events");
      const d = await res.json();
      if (res.ok && Array.isArray(d.events)) setUpgrades(d.events);
    } catch {
      /* upgrades list is non-critical */
    }
  }, []);

  const live = useSonarLive({
    conversationId,
    onClientActions,
    onTurnComplete: () => {
      onTurnComplete?.();
      void loadUpgrades();
    },
    onConversationCreated,
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/agent/events")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && Array.isArray(d.events)) setUpgrades(d.events);
      })
      .catch(() => {
        /* upgrades list is non-critical */
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleClose = useCallback(async () => {
    await live.shutdown();
    onClose();
  }, [live, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleClose]);

  if (!open) return null;

  const busy = live.phase === "thinking" || live.phase === "speaking";
  const phaseLabel =
    live.phase === "listening"
      ? "Boliye, main sun raha hoon"
      : live.phase === "idle"
        ? "Mic dabaiye ya neeche likhein"
        : "Golu kaam kar raha hai";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Golu Live — awaz se poora app chalayein"
    >
      {/* header */}
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600">
            <Mic className="h-4 w-4 text-white" aria-hidden />
          </span>
          <div>
            <h2 className="text-base font-bold leading-tight">Golu Live</h2>
            <p className="text-xs text-muted-foreground leading-tight">
              Awaz mein poora app — chats + papers
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="lg"
          onClick={() => void handleClose()}
          aria-label="Golu Live band karein"
          className="min-h-12 min-w-12 px-4"
        >
          <X className="h-5 w-5" aria-hidden />
          <span className="ml-1 font-semibold">Band</span>
        </Button>
      </header>

      {/* main scroll area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 live-scroll">
        <div className="mx-auto max-w-xl space-y-5 pb-2">
          <Orb phase={live.phase} level={live.level} onTap={live.tapMic} />
          <PhaseLabel phase={live.phase} />

          {live.error && (
            <div
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
              <span>{live.error}</span>
            </div>
          )}

          {/* transcript */}
          {(live.userText || live.assistantText) && (
            <section
              aria-label="Baat-cheet"
              className="space-y-3 rounded-xl border bg-card p-4"
            >
              {live.userText && (
                <div className="flex justify-end">
                  <p
                    dir={isRtlText(live.userText) ? "rtl" : "ltr"}
                    className={`max-w-[85%] rounded-2xl rounded-br-sm bg-neutral-900 px-4 py-3 text-[17px] leading-relaxed text-white ${
                      isRtlText(live.userText) ? "font-urdu text-right" : ""
                    }`}
                  >
                    {live.userText}
                  </p>
                </div>
              )}
              {live.assistantText && (
                <div className="flex justify-start">
                  <p
                    dir={isRtlText(live.assistantText) ? "rtl" : "ltr"}
                    className={`max-w-[85%] rounded-2xl rounded-bl-sm border bg-white px-4 py-3 text-[17px] leading-relaxed ${
                      isRtlText(live.assistantText) ? "font-urdu text-right" : ""
                    }`}
                  >
                    {live.assistantText}
                  </p>
                </div>
              )}
            </section>
          )}

          {/* live activity (what it is doing right now) */}
          {live.activity.length > 0 && (
            <section aria-label="Abhi kya kar raha hai" className="space-y-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-neutral-700">
                <Activity className="h-4 w-4" aria-hidden />
                Is waqt ke actions
              </h3>
              <ul className="space-y-1.5">
                {live.activity.map((a, i) => {
                  const Icon = TOOL_ICON[a.tool] ?? Wrench;
                  return (
                    <li
                      key={`${a.at}-${i}`}
                      className="flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-[15px]"
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                          a.ok ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">{a.summary}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* persistent upgrades log */}
          <section aria-label="Upgrades log" className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-neutral-700">
              <ArrowUp className="h-4 w-4" aria-hidden />
              Upgrades — Golu ne app mein kya badla
            </h3>
            {upgrades.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">
                Abhi tak koi change nahi. Golu se boliye — "class 7 ka science test
                banao" — aur yahan naya version show hoga.
              </p>
            ) : (
              <ScrollArea className="max-h-44 rounded-lg border">
                <ul className="divide-y">
                  {upgrades.slice(0, 15).map((ev) => {
                    const Icon = TOOL_ICON[ev.tool] ?? Wrench;
                    return (
                      <li
                        key={ev.id}
                        className="flex items-center gap-2.5 px-3 py-2.5 text-sm"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-700">
                          <Icon className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">{ev.summary}</span>
                        <time className="shrink-0 text-xs text-muted-foreground">
                          {new Date(ev.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </time>
                      </li>
                    );
                  })}
                </ul>
              </ScrollArea>
            )}
          </section>
        </div>
      </div>

      {/* bottom controls */}
      <footer className="border-t bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto max-w-xl space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Switch
                id="hands-free"
                checked={live.handsFree}
                onCheckedChange={live.toggleHandsFree}
                aria-label="Hands-free mode"
              />
              <label
                htmlFor="hands-free"
                className="text-sm font-medium select-none"
              >
                Hands-free · lagatar guftagu
              </label>
            </div>
            <span className="text-xs text-muted-foreground" aria-hidden>
              {phaseLabel}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={live.tapMic}
              disabled={live.phase === "opening_mic"}
              aria-label={
                live.phase === "listening"
                  ? "Sunna band kar ke process karein"
                  : "Mic on karein"
              }
              className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full text-white shadow-lg transition active:scale-95 disabled:opacity-50 ${
                live.phase === "listening"
                  ? "bg-red-600 animate-pulse"
                  : live.phase === "mic_error" || live.phase === "error"
                    ? "bg-neutral-500"
                    : "bg-emerald-600"
              }`}
            >
              {live.phase === "listening" ? (
                <Ear className="h-7 w-7" aria-hidden />
              ) : (
                <Mic className="h-7 w-7" aria-hidden />
              )}
            </button>

            <form
              className="flex min-w-0 flex-1 items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && typed.trim()) {
                  live.sendText(typed);
                  setTyped("");
                }
              }}
            >
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Ya yahan likhein: class 7 ka Islamiat test banao..."
                className="min-h-12 flex-1 text-base"
                aria-label="Likhi hue baat"
              />
              <Button
                type="submit"
                size="lg"
                disabled={busy || !typed.trim()}
                aria-label="Bhejein"
                className="min-h-12 min-w-12 px-4"
              >
                <SendHorizontal className="h-5 w-5" aria-hidden />
              </Button>
            </form>
          </div>
        </div>
      </footer>
    </div>
  );
}
