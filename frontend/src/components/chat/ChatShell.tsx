"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Menu, RotateCcw } from "lucide-react";
import {
  createComposeSession,
  deleteComposeSession,
  fetchComposeSession,
  forgetSession,
  listComposeSessions,
  listLocalSessions,
  mergeSessionLists,
  rememberSession,
  renameComposeSession,
  sendComposeMessage,
  sessionSummaryOf,
  sniffPaperLanguage,
  type ComposeSessionState,
  type ComposeSessionSummary,
} from "@/lib/api";
import CameraOverlay from "@/components/camera/CameraOverlay";
import ChatSidebar from "./ChatSidebar";
import MessageList, { type PendingMessage } from "./MessageList";
import PromptBar from "./PromptBar";
import StartersRow from "./StartersRow";
import PaperPreviewCard from "./PaperPreviewCard";
import AccountTab from "./AccountTab";

/** An in-flight teacher turn. sid === null means we are creating the session. */
interface PendingSend extends PendingMessage {
  sid: string | null;
}

function sortSessions(list: ComposeSessionSummary[]): ComposeSessionSummary[] {
  return [...list].sort((a, b) => {
    const ta = Date.parse(a.updated_at ?? a.created_at ?? "") || 0;
    const tb = Date.parse(b.updated_at ?? b.created_at ?? "") || 0;
    return tb - ta;
  });
}

/**
 * ChatShell — the new home screen. One conversation column with a floating
 * prompt bar, a history rail (drawer on mobile) and at most ONE contextual
 * affordance above the bar at any moment (camera chip OR retry chip).
 */
export default function ChatShell() {
  const [sessions, setSessions] = useState<ComposeSessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<ComposeSessionState | null>(null);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedSend, setFailedSend] = useState<PendingMessage | null>(null);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const activeIdRef = useRef<string | null>(null);
  const selectSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeIdRef.current = activeSession?.id ?? null;
  }, [activeSession]);

  /** Quietly refresh the sidebar list after any session mutation. The
   *  device registry is merged in — a list call can land on a serverless
   *  instance that has never seen this device's sessions. */
  const refreshSessions = useCallback(async () => {
    try {
      const server = await listComposeSessions();
      if (!mountedRef.current) return;
      setSessions(sortSessions(mergeSessionLists(server, listLocalSessions())));
    } catch {
      /* best-effort — the list stays as it was */
    }
  }, []);

  useEffect(() => {
    // Instant paint from the device registry, then reconcile with the server.
    setSessions(sortSessions(listLocalSessions()));
    void refreshSessions();
  }, [refreshSessions]);

  /** Send a teacher turn — creates the session first when there is none. */
  const send = useCallback(
    async (text: string, imageDataUrl?: string) => {
      const trimmed = text.trim();
      if (pending || (!trimmed && !imageDataUrl)) return; // double-send guard
      const sid = activeIdRef.current;
      setError(null);
      setFailedSend(null);
      setPending({ sid, text: trimmed, imageDataUrl });
      try {
        let next: ComposeSessionState;
        if (sid) {
          next = await sendComposeMessage(sid, trimmed, imageDataUrl);
        } else {
          // BUGFIX: a photo sent before any session exists must never be
          // dropped — create the session first, then deliver the photo as a
          // follow-up message turn (the create API takes text only).
          next = await createComposeSession(trimmed || undefined);
          if (imageDataUrl) {
            next = await sendComposeMessage(next.id, "", imageDataUrl);
          }
        }
        // Stale guard: the teacher switched chats while we were waiting.
        if (mountedRef.current && activeIdRef.current === sid) {
          setActiveSession(next);
        }
        rememberSession(sessionSummaryOf(next));
      } catch {
        if (mountedRef.current && activeIdRef.current === sid) {
          setFailedSend({ text: trimmed, imageDataUrl });
          setError("That didn't go through — let's try again.");
        }
      } finally {
        if (mountedRef.current) setPending(null);
        void refreshSessions();
      }
    },
    [pending, refreshSessions]
  );

  /** Open a past chat (sidebar click). */
  const selectSession = useCallback(
    async (id: string) => {
      const seq = ++selectSeqRef.current;
      setSidebarOpen(false);
      setError(null);
      setFailedSend(null);
      setLoadingSessionId(id);
      try {
        const session = await fetchComposeSession(id);
        if (!mountedRef.current || selectSeqRef.current !== seq) return; // stale
        setActiveSession(session);
        rememberSession(sessionSummaryOf(session));
      } catch (e) {
        const gone = (e as { status?: number })?.status === 404;
        if (gone) forgetSession(id); // instance rotated — stop offering it
        if (mountedRef.current && selectSeqRef.current === seq) {
          setError(gone ? "That chat is no longer on the server." : "Couldn't open that chat.");
        }
      } finally {
        if (mountedRef.current && selectSeqRef.current === seq) {
          setLoadingSessionId(null);
        }
      }
    },
    []
  );

  /** Back to the warm empty state. */
  const newChat = useCallback(() => {
    selectSeqRef.current++; // drop any in-flight chat load
    setSidebarOpen(false);
    setActiveSession(null);
    setError(null);
    setFailedSend(null);
  }, []);

  const handleRename = useCallback(
    async (id: string, title: string) => {
      try {
        const updated = await renameComposeSession(id, title);
        if (!mountedRef.current) return;
        rememberSession(sessionSummaryOf(updated));
        if (activeIdRef.current === updated.id) setActiveSession(updated);
      } catch {
        /* keep the old title */
      }
      void refreshSessions();
    },
    [refreshSessions]
  );

  const handleDelete = useCallback(
    async (id: string) => {
      forgetSession(id);
      try {
        await deleteComposeSession(id);
      } catch {
        /* it will reappear in the list if it really survived */
      }
      if (!mountedRef.current) return;
      if (activeIdRef.current === id) {
        setActiveSession(null);
        setError(null);
        setFailedSend(null);
      }
      void refreshSessions();
    },
    [refreshSessions]
  );

  // ---- Derived view state -------------------------------------------------

  const messages = activeSession?.messages ?? [];
  const intake = activeSession?.intake ?? null;
  const paper = activeSession?.paper ?? null;

  /** The paper's own content decides the preview language — the session hint
   *  (defaulting to "sindhi", sniffed once from the first chat message)
   *  would print Sindhi option letters on an English paper. */
  const paperLanguage = useMemo(
    () => (paper ? sniffPaperLanguage(paper) : "sindhi"),
    [paper]
  );

  /** Cache-bust the PDF only when the PAPER changes — not on every chat turn
   *  (session updated_at moves even when the paper is untouched). */
  const paperRevision = useMemo(
    () => (paper ? JSON.stringify(paper) : undefined),
    [paper]
  );

  /** The optimistic bubble only belongs to the session it was sent to. */
  const viewablePending = useMemo<PendingMessage | null>(() => {
    if (!pending) return null;
    const current = activeSession?.id ?? null;
    return pending.sid === current ? { text: pending.text, imageDataUrl: pending.imageDataUrl } : null;
  }, [pending, activeSession]);

  const lastMessage = messages.length ? messages[messages.length - 1] : null;

  /** The engine flagged its own last reply as failed → offer a retry. */
  const engineError =
    !!lastMessage &&
    lastMessage.role === "assistant" &&
    lastMessage.meta?.engine_error === true;

  const retryPayload = useMemo<PendingMessage | null>(() => {
    if (failedSend) return failedSend;
    if (!engineError) return null;
    for (let i = messages.length - 2; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "teacher") {
        return {
          text: m.text,
          imageDataUrl:
            typeof m.meta?.image_data_url === "string" ? m.meta.image_data_url : undefined,
        };
      }
    }
    return null;
  }, [failedSend, engineError, messages]);

  /** The assistant invited a photo → camera chip above the prompt bar. */
  const suggestCamera =
    !engineError &&
    !!lastMessage &&
    lastMessage.role === "assistant" &&
    lastMessage.meta?.suggest_camera === true;

  const showHero =
    activeSession === null && pending === null && loadingSessionId === null;

  const handleRetry = useCallback(() => {
    if (retryPayload) void send(retryPayload.text, retryPayload.imageDataUrl);
  }, [retryPayload, send]);

  /** Camera chip → the full-screen AR capture overlay (shutter + gallery
   *  pick both live inside it, downscaled to ≤1600px JPEG before sending). */
  const handleCameraChip = useCallback(() => {
    setCameraOpen(true);
  }, []);

  const handleCameraClose = useCallback(() => setCameraOpen(false), []);

  const handleCameraCapture = useCallback(
    (dataUrl: string) => {
      setCameraOpen(false);
      void send("", dataUrl);
    },
    [send]
  );

  // ---- Render -------------------------------------------------------------

  return (
    <div className="h-dvh flex bg-white">
      <ChatSidebar
        sessions={sessions}
        activeId={activeSession?.id ?? null}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNewChat={newChat}
        onSelect={(id) => void selectSession(id)}
        onRename={(id, title) => void handleRename(id, title)}
        onDelete={(id) => void handleDelete(id)}
      />

      <main className="flex-1 flex flex-col min-w-0 relative">
        {/* Mobile: open the chat list */}
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open chat list"
          className="lg:hidden absolute left-3 top-3 z-20 w-9 h-9 rounded-full bg-white/85 backdrop-blur border border-[#E4E4E7] flex items-center justify-center text-[#71717A] hover:text-[#18181B] transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
        >
          <Menu className="w-4 h-4" />
        </button>

        {loadingSessionId ? (
          <div className="flex-1 flex items-center justify-center px-4">
            <p className="text-sm text-[#71717A]">Opening your chat…</p>
          </div>
        ) : showHero ? (
          <div className="flex-1 overflow-y-auto sd-chat-scroll">
            <div className="max-w-3xl mx-auto w-full px-4 py-6 min-h-full flex flex-col items-center justify-center gap-8">
              <div className="text-center space-y-2">
                <p className="text-sm font-semibold tracking-tight text-[#18181B]">
                  SonarDocs
                </p>
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#18181B]">
                  What are we making today?
                </h1>
              </div>
              <StartersRow onPick={(t) => void send(t)} disabled={pending !== null} />
            </div>
          </div>
        ) : (
          <MessageList
            messages={messages}
            pending={viewablePending}
            intake={intake}
            showIntake={intake !== null && paper === null}
            afterMessages={
              paper && activeSession ? (
                <PaperPreviewCard
                  key={activeSession.id}
                  paper={paper}
                  language={paperLanguage}
                  title={activeSession.title}
                  sessionId={activeSession.id}
                  revision={paperRevision}
                />
              ) : null
            }
          />
        )}

        {/* Floating prompt area — blurred, safe-area aware */}
        <div className="sticky bottom-0 z-10 bg-white/85 backdrop-blur-md">
          {(error !== null || engineError) && !pending ? (
            <div className="max-w-3xl mx-auto w-full px-4 pt-3 flex flex-wrap items-center gap-3 animate-fade-up">
              <p className="text-sm text-[#71717A]">
                {error ?? "That last step didn't work on my side."}
              </p>
              {retryPayload && (
                <button
                  type="button"
                  onClick={handleRetry}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E4E7] bg-white px-3.5 py-1.5 text-sm font-medium text-[#18181B] transition duration-200 hover:border-[#18181B]/30 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Try again
                </button>
              )}
            </div>
          ) : suggestCamera && !pending ? (
            <div className="max-w-3xl mx-auto w-full px-4 pt-3 animate-fade-up">
              <button
                type="button"
                onClick={handleCameraChip}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E4E7] bg-white px-3.5 py-1.5 text-sm font-medium text-[#18181B] transition duration-200 hover:border-[#18181B]/30 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
              >
                <Camera className="w-3.5 h-3.5" /> Send a photo
              </button>
            </div>
          ) : null}

          <PromptBar onSend={(t) => void send(t)} sending={pending !== null} />
        </div>
      </main>

      {/* AR capture overlay — mounted only while open so every open starts
          from a clean stream + guidance state (no stale frames on reopen). */}
      {cameraOpen && (
        <CameraOverlay
          open
          onClose={handleCameraClose}
          onCapture={handleCameraCapture}
        />
      )}

      <AccountTab />
    </div>
  );
}
