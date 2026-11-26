"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MicEngine, base64ToBytes } from "@/lib/voice/wav";

export type LivePhase =
  | "idle"
  | "opening_mic"
  | "listening"
  | "thinking"
  | "speaking"
  | "mic_error"
  | "error";

export type LiveActivity = {
  tool: string;
  summary: string;
  ok: boolean;
  at: string;
};

export type LiveChange = {
  kind: "document_created" | "document_updated" | "message_written";
  documentId?: string;
  chatId?: string;
  title?: string;
  version?: number;
  summary: string;
};

type TurnResponse = {
  conversationId: string;
  reply: string;
  activity: LiveActivity[];
  changes: LiveChange[];
  clientActions: {
    type: "open_chat" | "open_document" | "show_templates";
    id?: string;
  }[];
  documentId?: string;
};

export type ClientAction = TurnResponse["clientActions"][number];

/* VAD tuning */
const LEVEL_START = 0.045; // speech begins above this RMS
const SILENCE_MS = 1300; // stop after this much silence
const MIN_SPEECH_MS = 350; // ignore blips shorter than this
const MAX_CAPTURE_MS = 30000; // hard cap on one utterance
const VAD_TICK_MS = 100;

export function useSonarLive(options: {
  conversationId: string | null;
  onConversationCreated?: (id: string) => void;
  onClientActions?: (actions: ClientAction[]) => void;
  onTurnComplete?: () => void;
}) {
  const {
    conversationId,
    onConversationCreated,
    onClientActions,
    onTurnComplete,
  } = options;
  const [phase, setPhase] = useState<LivePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [userText, setUserText] = useState<string | null>(null);
  const [assistantText, setAssistantText] = useState<string | null>(null);
  const [activity, setActivity] = useState<LiveActivity[]>([]);
  const [changes, setChanges] = useState<LiveChange[]>([]);
  const [handsFree, setHandsFree] = useState(false);

  const micRef = useRef<MicEngine | null>(null);
  const micOpenRef = useRef(false);
  const playCtxRef = useRef<AudioContext | null>(null);
  const currentSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const speakTokenRef = useRef(0);
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelRef = useRef(0);
  const capturingRef = useRef(false);
  const speechStartedAtRef = useRef(0);
  const lastVoiceAtRef = useRef(0);
  const emptyRetriesRef = useRef(0);
  const handsFreeRef = useRef(false);
  const convoRef = useRef(conversationId);
  const phaseRef = useRef<LivePhase>("idle");
  // mutable bus of the latest loop functions (mutual recursion between
  // startListening <-> finishCapture without stale closures or frozen refs)
  const busRef = useRef<{ start: () => void; finish: () => void }>({
    start: () => {},
    finish: () => {},
  });

  // mirrors kept in sync via effects (never during render)
  useEffect(() => {
    convoRef.current = conversationId;
  }, [conversationId]);

  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

  const setPhaseSafe = useCallback((p: LivePhase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  /* ---------------- playback ---------------- */

  const ensurePlayCtx = useCallback((): AudioContext => {
    if (!playCtxRef.current || playCtxRef.current.state === "closed") {
      playCtxRef.current = new AudioContext();
    }
    if (playCtxRef.current.state === "suspended") {
      void playCtxRef.current.resume();
    }
    return playCtxRef.current;
  }, []);

  const stopPlayback = useCallback(() => {
    try {
      currentSrcRef.current?.stop();
    } catch {
      /* already stopped */
    }
    currentSrcRef.current = null;
  }, []);

  const playWavBase64 = useCallback(
    (b64: string, ctx: AudioContext): Promise<void> =>
      new Promise((resolve) => {
        try {
          const bytes = base64ToBytes(b64);
          const copy = new ArrayBuffer(bytes.length);
          new Uint8Array(copy).set(bytes);
          void ctx.decodeAudioData(copy, (buf) => {
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);
            src.onended = () => {
              if (currentSrcRef.current === src) currentSrcRef.current = null;
              resolve();
            };
            currentSrcRef.current = src;
            src.start();
          }, () => resolve());
        } catch {
          resolve();
        }
      }),
    []
  );

  /* ---------------- the shared brain pipeline ---------------- */

  const processUtterance = useCallback(
    async (text: string, source: "chat" | "voice") => {
      const token = ++speakTokenRef.current;
      setError(null);
      setUserText(text);
      setAssistantText(null);
      setPhaseSafe("thinking");

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: convoRef.current,
            text,
            source,
          }),
        });
        if (token !== speakTokenRef.current) return;
        const data = (await res.json()) as TurnResponse & { error?: string };
        if (!res.ok) {
          setPhaseSafe("error");
          setError(data?.error ?? "Kuch masla hua — dobara koshish karein.");
          setHandsFree(false);
          return;
        }

        setAssistantText(data.reply);
        if (data.activity?.length) {
          setActivity((prev) => [...data.activity, ...prev].slice(0, 30));
        }
        if (data.changes?.length) {
          setChanges((prev) => [...data.changes, ...prev].slice(0, 30));
        }
        if (data.conversationId && data.conversationId !== convoRef.current) {
          convoRef.current = data.conversationId;
          onConversationCreated?.(data.conversationId);
        }
        if (data.clientActions?.length) {
          onClientActions?.(data.clientActions);
        }
        if ((data.changes?.length ?? 0) > 0 || data.activity?.length) {
          onTurnComplete?.();
        }

        /* speak the reply */
        if (token !== speakTokenRef.current) return;
        setPhaseSafe("speaking");
        const sp = await fetch("/api/voice/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: data.reply }),
        });
        if (token !== speakTokenRef.current) return;
        const spData = (await sp.json()) as { chunks?: string[] };
        if (sp.ok && spData.chunks?.length) {
          const ctx = ensurePlayCtx();
          for (const chunk of spData.chunks) {
            if (token !== speakTokenRef.current) return;
            await playWavBase64(chunk, ctx);
          }
        }
        if (token !== speakTokenRef.current) return;

        if (handsFreeRef.current) {
          busRef.current.start();
        } else {
          setPhaseSafe("idle");
        }
      } catch {
        if (token !== speakTokenRef.current) return;
        setPhaseSafe("error");
        setError("Network masla — internet check karke dobara koshish karein.");
        setHandsFree(false);
      }
    },
    [
      ensurePlayCtx,
      playWavBase64,
      setPhaseSafe,
      onConversationCreated,
      onClientActions,
      onTurnComplete,
    ]
  );

  /* ---------------- VAD ---------------- */

  const stopVad = useCallback(() => {
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
  }, []);

  const finishCapture = useCallback(async () => {
    const mic = micRef.current;
    stopVad();
    capturingRef.current = false;
    setPhaseSafe("thinking");
    let audio: { base64: string; ms: number } | null = null;
    try {
      audio = (await mic?.stopCapture()) ?? null;
    } catch {
      audio = null;
    }

    if (!audio || audio.ms < 500) {
      // Nobody actually spoke
      emptyRetriesRef.current += 1;
      if (handsFreeRef.current && emptyRetriesRef.current < 3) {
        busRef.current.start();
      } else {
        setHandsFree(false);
        setPhaseSafe("idle");
        if (emptyRetriesRef.current >= 3) {
          setError("Awaz nahi pakri gayi — mic ke qareeb bol kar dekhein, ya likh kar poochein.");
        }
      }
      return;
    }

    try {
      const t = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audio_base64: audio.base64 }),
      });
      const d = (await t.json()) as { text?: string; error?: string };
      if (!t.ok || !d.text) {
        setPhaseSafe("error");
        setError(d.error ?? "Aap ki awaz samajh nahi aayi — dobara bolein.");
        setHandsFree(false);
        return;
      }
      emptyRetriesRef.current = 0;
      await processUtterance(d.text, "voice");
    } catch {
      setPhaseSafe("error");
      setError("Awaz bhejne mein masla hua — dobara koshish karein.");
      setHandsFree(false);
    }
  }, [processUtterance, setPhaseSafe, stopVad]);

  const startListening = useCallback(async () => {
    stopVad();
    stopPlayback();
    setError(null);
    setPhaseSafe("opening_mic");
    try {
      if (!micRef.current) micRef.current = new MicEngine();
      const mic = micRef.current;
      if (!micOpenRef.current || !mic.isOpen) {
        await mic.open();
        mic.onLevel = (l) => {
          levelRef.current = l;
          setLevel(l);
        };
        micOpenRef.current = true;
      }
      mic.startCapture();
      capturingRef.current = true;
      speechStartedAtRef.current = 0;
      lastVoiceAtRef.current = Date.now();
      setUserText(null);
      setAssistantText(null);
      setPhaseSafe("listening");

      stopVad();
      vadTimerRef.current = setInterval(() => {
        const now = Date.now();
        const l = levelRef.current;
        if (capturingRef.current && l > LEVEL_START) {
          if (speechStartedAtRef.current === 0) {
            speechStartedAtRef.current = now;
          }
          lastVoiceAtRef.current = now;
        } else if (capturingRef.current && speechStartedAtRef.current > 0) {
          const spokenMs = lastVoiceAtRef.current - speechStartedAtRef.current;
          const silentMs = now - lastVoiceAtRef.current;
          if (
            spokenMs > MIN_SPEECH_MS &&
            silentMs > SILENCE_MS
          ) {
            busRef.current.finish();
            return;
          }
        }
        if (
          capturingRef.current &&
          micRef.current &&
          micRef.current.captureMs > MAX_CAPTURE_MS
        ) {
          busRef.current.finish();
        }
      }, VAD_TICK_MS);
    } catch {
      setPhaseSafe("mic_error");
      setHandsFree(false);
      setError(
        "Mic nahi khul saka — browser ko mic permission dein, ya neeche likh kar poochein."
      );
    }
  }, [setPhaseSafe, stopPlayback, stopVad]);

  /** Keep the bus pointed at the latest loop functions. */
  useEffect(() => {
    busRef.current.start = () => void startListening();
    busRef.current.finish = () => void finishCapture();
  }, [startListening, finishCapture]);

  /* ---------------- public controls ---------------- */

  /** Tap the mic while listening -> stop now and process what was heard. */
  const tapMic = useCallback(() => {
    const p = phaseRef.current;
    if (p === "listening") {
      busRef.current.finish();
    } else if (p === "speaking" || p === "thinking") {
      // barge-in: stop the voice, go back to listening if hands-free
      speakTokenRef.current += 1;
      stopPlayback();
      if (handsFreeRef.current) {
        busRef.current.start();
      } else {
        setPhaseSafe("idle");
      }
    } else if (p === "idle" || p === "error" || p === "mic_error") {
      void startListening();
    } else if (p === "opening_mic") {
      /* wait — mic is opening */
    }
  }, [setPhaseSafe, stopPlayback]);

  const sendText = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const p = phaseRef.current;
      if (p === "listening") {
        stopVad();
        capturingRef.current = false;
        micRef.current?.discardCapture();
      }
      if (p === "speaking") {
        speakTokenRef.current += 1;
        stopPlayback();
      }
      void processUtterance(clean, "chat");
    },
    [processUtterance, stopPlayback, stopVad]
  );

  const toggleHandsFree = useCallback(() => {
    setHandsFree((prev) => {
      const next = !prev;
      handsFreeRef.current = next;
      if (next && (phaseRef.current === "idle" || phaseRef.current === "error" || phaseRef.current === "mic_error")) {
        busRef.current.start();
      }
      if (!next && phaseRef.current === "listening") {
        stopVad();
        capturingRef.current = false;
        micRef.current?.discardCapture();
        setPhaseSafe("idle");
      }
      return next;
    });
  }, [setPhaseSafe, stopVad]);

  const reset = useCallback(() => {
    speakTokenRef.current += 1;
    stopPlayback();
    stopVad();
    capturingRef.current = false;
    micRef.current?.discardCapture();
    setUserText(null);
    setAssistantText(null);
    setError(null);
    setActivity([]);
    setChanges([]);
    setPhaseSafe("idle");
  }, [setPhaseSafe, stopPlayback, stopVad]);

  /** Full teardown (panel closed). */
  const shutdown = useCallback(async () => {
    speakTokenRef.current += 1;
    stopPlayback();
    stopVad();
    handsFreeRef.current = false;
    setHandsFree(false);
    capturingRef.current = false;
    await micRef.current?.close();
    micOpenRef.current = false;
    emptyRetriesRef.current = 0;
    setPhaseSafe("idle");
  }, [setPhaseSafe, stopPlayback, stopVad]);

  useEffect(() => {
    return () => {
      speakTokenRef.current += 1;
      stopVad();
      void micRef.current?.close();
      void playCtxRef.current?.close();
    };
  }, []);

  return {
    phase,
    level,
    error,
    userText,
    assistantText,
    activity,
    changes,
    handsFree,
    tapMic,
    sendText,
    toggleHandsFree,
    reset,
    shutdown,
  };
}
