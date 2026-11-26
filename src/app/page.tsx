"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ChatView, type TurnActivity } from "@/components/sonar/chat-view";
import { PapersTab, PaperViewer } from "@/components/sonar/papers-tab";
import { LivePanel } from "@/components/sonar/live-panel";
import type { ClientAction } from "@/hooks/use-sonar-live";
import type { DocFull, DocMeta, SonarThread } from "@/lib/sonar/types";

type ConvSummary = { id: string; title: string; updatedAt: string; preview: string };

export default function Home() {
  const { toast } = useToast();
  const [tab, setTab] = useState<"chat" | "papers">("chat");
  const [conversations, setConversations] = useState<ConvSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [thread, setThread] = useState<SonarThread | null>(null);
  const [documents, setDocuments] = useState<DocMeta[]>([]);
  const [sending, setSending] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const [viewerDoc, setViewerDoc] = useState<DocFull | null>(null);
  /** The pending paper request waiting for the teacher's template choice. */
  const [templateAsk, setTemplateAsk] = useState<{ request: string } | null>(null);
  /** The last turn's honest pipeline trace (research/planning/calculations). */
  const [turnActivity, setTurnActivity] = useState<TurnActivity[] | null>(null);
  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = activeConvId;
  const threadRef = useRef<SonarThread | null>(null);
  threadRef.current = thread;

  /* ---------------- loaders ---------------- */

  const refreshConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/conversations");
      const d = await res.json();
      if (res.ok) setConversations(d.conversations ?? []);
    } catch {
      /* non-critical */
    }
  }, []);

  const refreshDocuments = useCallback(async () => {
    try {
      const res = await fetch("/api/documents");
      const d = await res.json();
      if (res.ok) setDocuments(d.documents ?? []);
    } catch {
      /* non-critical */
    }
  }, []);

  const loadThread = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/conversations/${id}`);
      if (!res.ok) return;
      const d = await res.json();
      setThread({
        id: d.id,
        title: d.title,
        messages: d.messages ?? [],
        documents: d.documents ?? [],
      });
    } catch {
      /* keep current thread */
    }
  }, []);

  useEffect(() => {
    void refreshConversations();
    void refreshDocuments();
  }, [refreshConversations, refreshDocuments]);

  /* ---------------- chat send (typed path) ---------------- */

  const handleSend = useCallback(
    async (text: string, chosenTemplate?: string) => {
      const clean = text.trim();
      if (!clean || sending) return;
      setSending(true);
      setTemplateAsk(null);
      setTurnActivity(null);
      const tmpMsg = {
        id: `tmp-${Date.now()}`,
        role: "user" as const,
        content: clean,
        createdAt: new Date().toISOString(),
      };
      setThread((prev) =>
        prev
          ? { ...prev, messages: [...prev.messages, tmpMsg] }
          : {
              id: "pending",
              title: clean.slice(0, 48),
              messages: [tmpMsg],
              documents: [],
            }
      );

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: activeConvRef.current,
            text: clean,
            source: "chat",
            chosenTemplate,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          toast({
            title: "Masla hua",
            description: data?.error ?? "Dobara koshish karein.",
            variant: "destructive",
          });
          return;
        }
        const newId: string = data.conversationId;
        if (newId !== activeConvRef.current) {
          setActiveConvId(newId);
          activeConvRef.current = newId;
          void refreshConversations();
        }
        /* Golu asked for a template choice — remember the request so the
           chips can re-fire it once the teacher picks one. */
        const asked = (data.clientActions ?? []).some(
          (a: ClientAction) => a.type === "show_templates"
        );
        if (asked) setTemplateAsk({ request: clean });
        setTurnActivity(Array.isArray(data.activity) && data.activity.length > 0 ? data.activity : null);
        await loadThread(newId);
        if ((data.changes?.length ?? 0) > 0) void refreshDocuments();
      } catch {
        toast({
          title: "Network masla",
          description: "Internet check karke dobara bhejein.",
          variant: "destructive",
        });
      } finally {
        setSending(false);
      }
    },
    [loadThread, refreshConversations, refreshDocuments, sending, toast]
  );

  /* ---------------- viewer + navigation ---------------- */

  const openDocument = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/documents/${id}`);
      if (!res.ok) {
        toast({ title: "Paper nahi khula", variant: "destructive" });
        return;
      }
      const d = await res.json();
      setViewerDoc(d);
    } catch {
      toast({ title: "Paper nahi khula", variant: "destructive" });
    }
  }, [toast]);

  const handleClientActions = useCallback(
    (actions: ClientAction[]) => {
      for (const a of actions) {
        if (a.type === "open_chat") {
          setTab("chat");
          setActiveConvId(a.id ?? null);
          activeConvRef.current = a.id ?? null;
          if (a.id) void loadThread(a.id);
        } else if (a.type === "open_document") {
          void openDocument(a.id ?? "");
        } else if (a.type === "show_templates") {
          /* Chips render inside the chat; the pending request is the last
             teacher turn (typed or voice) from the thread. */
          const lastUser = [...(threadRef.current?.messages ?? [])]
            .reverse()
            .find((m) => m.role === "user");
          setTemplateAsk({ request: lastUser?.content ?? "" });
        }
      }
    },
    [loadThread, openDocument]
  );

  const handleTurnComplete = useCallback(() => {
    void refreshConversations();
    void refreshDocuments();
    if (activeConvRef.current) void loadThread(activeConvRef.current);
  }, [loadThread, refreshConversations, refreshDocuments]);

  const handleConversationCreated = useCallback(
    (id: string) => {
      setActiveConvId(id);
      activeConvRef.current = id;
      void refreshConversations();
    },
    [refreshConversations]
  );

  const openConversation = useCallback(
    (id: string) => {
      setTab("chat");
      setActiveConvId(id);
      activeConvRef.current = id;
      void loadThread(id);
    },
    [loadThread]
  );

  const newChat = useCallback(() => {
    setActiveConvId(null);
    activeConvRef.current = null;
    setThread(null);
    setTemplateAsk(null);
  }, []);

  /* ---------------- render ---------------- */

  return (
    <div className="flex h-screen flex-col bg-background supports-[height:100dvh]:h-dvh">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-900">
              <GraduationCap className="h-5 w-5 text-white" aria-hidden />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-extrabold leading-tight">
                SonarDocs
              </h1>
              <p className="hidden truncate text-[11px] text-muted-foreground leading-tight sm:block">
                Papers, made by chatting · Golu ka dimagh
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1.5" aria-label="Main tabs">
            <Button
              variant={tab === "chat" ? "default" : "outline"}
              size="lg"
              onClick={() => setTab("chat")}
              aria-pressed={tab === "chat"}
              className="min-h-11 px-3 font-semibold sm:px-4"
            >
              Chat
            </Button>
            <Button
              variant={tab === "papers" ? "default" : "outline"}
              size="lg"
              onClick={() => setTab("papers")}
              aria-pressed={tab === "papers"}
              className="min-h-11 px-3 font-semibold sm:px-4"
            >
              Papers
              {documents.length > 0 && (
                <span className="ml-1.5 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">
                  {documents.length}
                </span>
              )}
            </Button>
            <Button
              onClick={() => setLiveOpen(true)}
              size="lg"
              className="min-h-11 bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-700 sm:px-4"
              aria-label="Golu Live kholein — awaz se poora app chalayein"
            >
              <Mic className="h-5 w-5" aria-hidden />
              <span className="hidden sm:inline">Golu Live</span>
            </Button>
          </nav>
        </div>

        {/* recent chats strip */}
        {conversations.length > 0 && tab === "chat" && (
          <div className="border-t">
            <div className="live-scroll mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 py-2">
              <button
                onClick={newChat}
                className={`shrink-0 rounded-full border px-3.5 py-2.5 text-sm font-semibold transition ${
                  activeConvId === null
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "bg-card hover:bg-accent"
                }`}
              >
                + Naya chat
              </button>
              {conversations.slice(0, 10).map((c) => (
                <button
                  key={c.id}
                  onClick={() => openConversation(c.id)}
                  className={`max-w-44 shrink-0 truncate rounded-full border px-3.5 py-2.5 text-sm transition ${
                    activeConvId === c.id
                      ? "border-neutral-900 bg-neutral-900 text-white"
                      : "bg-card hover:bg-accent"
                  }`}
                  aria-label={`Chat kholein: ${c.title}`}
                >
                  {c.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      <main className="flex min-h-0 flex-1 flex-col">
        {tab === "chat" ? (
          <ChatView
            thread={thread}
            sending={sending}
            onSend={(t) => void handleSend(t)}
            onOpenDoc={(id) => void openDocument(id)}
            onNewChat={newChat}
            templateAsk={templateAsk}
            onPickTemplate={(templateId) => {
              const request =
                templateAsk?.request ||
                "Template chun liya hai — ab upar wala paper bana dein.";
              void handleSend(request, templateId);
            }}
            turnActivity={turnActivity}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto live-scroll">
            <PapersTab documents={documents} onOpenDoc={(id) => void openDocument(id)} />
          </div>
        )}
      </main>

      <footer className="mt-auto border-t bg-background">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-[11px] text-muted-foreground">
          <span>SonarDocs · Golu Live — poora app awaz mein</span>
          <span>
            Engine: Z.ai LLM + ASR + TTS (Gemini Live region-blocked in sandbox —
            swappable)
          </span>
        </div>
      </footer>

      <PaperViewer doc={viewerDoc} onClose={() => setViewerDoc(null)} />

      <LivePanel
        open={liveOpen}
        onClose={() => setLiveOpen(false)}
        conversationId={activeConvId}
        onClientActions={handleClientActions}
        onTurnComplete={handleTurnComplete}
        onConversationCreated={(id) => {
          setActiveConvId(id);
          activeConvRef.current = id;
          void refreshConversations();
        }}
      />
    </div>
  );
}
