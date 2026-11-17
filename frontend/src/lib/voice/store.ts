"use client";

import { useSyncExternalStore } from "react";

/**
 * store — the voice session's single source of truth, OUTSIDE React.
 *
 * The hands-free engine (engine.ts) is a long-lived imperative controller:
 * an AudioContext, a rAF VAD loop, fetches and an audio queue. React only
 * needs to READ its phase — so the state lives in a tiny external store
 * (useSyncExternalStore) instead of provoking re-render storms from the
 * render loop. The mascot reads `voiceAmplitude` directly in its own rAF
 * loop (zero React renders per frame — same contract as the old Mascot).
 */

export type VoicePhase =
  | "off" // no session
  | "starting" // mic permission + graph spin-up
  | "listening" // hands-free ears open, waiting for the teacher
  | "hearing" // the teacher is speaking right now (VAD open)
  | "thinking" // utterance captured → ASR + converse in flight
  | "talking"; // Golu is speaking (barge-in armed)

export interface VoiceIntake {
  label: string;
  value: string;
}

export interface VoiceStoreState {
  phase: VoicePhase;
  /** One honest line when something fails — auto-clears (quiet exit). */
  error: string | null;
  /** The teacher's last captured utterance (the live transcript line). */
  heard: string;
  /** Golu's last spoken reply. */
  reply: string;
  /** The SILENT auto-filled intake state (never a UI card). */
  intakes: VoiceIntake[];
  /** Bumps every time `intakes` changes — the "noted" whisper trigger. */
  notedSeq: number;
  /** Bumps when the background extractor declares the doc READY and the
   *  submission has been dispatched through the normal chat pipeline. */
  readySeq: number;
  /** Which brain is driving the session. */
  brain: "relay" | "gemini-live";
  /** THE CONNECTED PROOF (user mandate: "it should point that it's
   *  connected"): true the moment the mic graph is live and the engine is
   *  armed — the UI shows a MIC LIVE badge, not just a silent hope. */
  micLive: boolean;
}

const initial: VoiceStoreState = {
  phase: "off",
  error: null,
  heard: "",
  reply: "",
  intakes: [],
  notedSeq: 0,
  readySeq: 0,
  brain: "relay",
  micLive: false,
};

let state: VoiceStoreState = initial;
const listeners = new Set<() => void>();

export function getVoiceState(): VoiceStoreState {
  return state;
}

export function setVoiceState(patch: Partial<VoiceStoreState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useVoiceState(): VoiceStoreState {
  return useSyncExternalStore(subscribe, getVoiceState, getVoiceState);
}

/** 0..1 live output amplitude — read by the 3D mascot's rAF loop for the
 *  voice-driven ripples (never triggers a React render). */
export const voiceAmplitude: { current: number } = { current: 0 };

/** 0..1 live MIC input level — the ears' VU meter. The listening UI reads
 *  it in its own rAF loop (level bars), zero React re-renders per frame. */
export const micLevel: { current: number } = { current: 0 };
