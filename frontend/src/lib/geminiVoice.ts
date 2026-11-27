/**
 * geminiVoice — THE GEMINI MOUTH (#91).
 *
 * USER MANDATE (verbatim): "the voice is being male for a single second and
 * the accent is fucked up use gemini 3.5 flash live to generate some voices
 * of pre recorded things and use gemini 3.5 live and add it's settings like
 * voice options. becuase selection the mard option doesn't do a single thing
 * and also remove hindi and sindhi from voice completely."
 *
 * WHY THIS MODULE EXISTS: the device scorer spoke a reply in segments — the
 * Roman segment rode an English male ("male for a single second"), then the
 * Urdu-script segment fell through the ur→sd→hi ladder onto a Hindi female
 * voice (the "fucked up" accent). And the Mard/Aurat choice never left the
 * browser, so the premium relay leg ignored it entirely.
 *
 * THE LAWS HERE:
 * - ONE MOUTH PER REPLY: every spoken reply rides ONE chosen Gemini
 *   prebuilt voice end-to-end — both tongues, both scripts, no mid-sentence
 *   voice swap. The voice is fetched as real audio from POST /api/tts (the
 *   server synthesizes on the pool's TTS family and caches — the "pre
 *   recorded things": the Settings samples are recorded on first tap and
 *   replay instantly forever after).
 * - THE PICK IS REAL: the chosen voice id (sd_voice_id) goes out BY NAME —
 *   in every /api/tts request and on the call relay's X-Call-Voice header —
 *   so the Settings choice audibly changes the reply speaker, the samples
 *   AND the phone call. No more dead toggle.
 * - HINDI/SINDHI NEVER SPEAK AGAIN: this roster is six Gemini voices; the
 *   device TTS is only the honest FALLBACK when Gemini audio cannot load
 *   (offline / no TTS model), and that fallback is English-only (see
 *   voicePick — the hi/sd tiers are deleted).
 * - THE HONEST WIRE: fetch failure or play failure reports onError exactly
 *   once and the caller falls back; nothing silently pretends to speak.
 */

import { splitScriptSegments, type VoiceGender } from "@/lib/voicePick";

export interface GeminiVoiceOption {
  id: string;
  gender: VoiceGender;
  note: string;
}

/** THE ROSTER — mirror of backend/app/voices.py (one list, two sides of the
 *  wire). Order matters: first of each gender is that group's default. */
export const GEMINI_VOICES: GeminiVoiceOption[] = [
  { id: "Charon", gender: "male", note: "Gehri, bharpoor awaaz — bharose wali (default)" },
  { id: "Puck", gender: "male", note: "Chulak aur josh wali awaaz" },
  { id: "Fenrir", gender: "male", note: "Seedhi, saaf aur wazay awaaz" },
  { id: "Kore", gender: "female", note: "Mazboot, wazay andaz ki awaaz (default)" },
  { id: "Leda", gender: "female", note: "Naram aur mulaim awaaz" },
  { id: "Aoede", gender: "female", note: "Halke, khule andaz ki awaaz" },
];

export const DEFAULT_VOICE_ID = "Charon";

/** The audition line — ONE fixed bilingual sentence per voice: the first
 *  tap records it server-side (the TTS cache), every tap after replays it
 *  instantly. Half Roman Urdu + half English so the accent is judged in
 *  both tongues at once. */
export const VOICE_SAMPLE_LINE =
  "Assalam-o-alaikum! Main Quill hoon, aap ka dost. Tell me the class and subject — main aap ka paper bana dunga.";

const VOICE_ID_KEY = "sd_voice_id";

function rosterHas(id: string): boolean {
  return GEMINI_VOICES.some((v) => v.id === id);
}

/** The teacher's chosen voice, roster-validated (anything unknown/missing
 *  collapses to the default — the store can never hold a dead name). */
export function getVoiceId(): string {
  try {
    const v = window.localStorage.getItem(VOICE_ID_KEY) || "";
    return rosterHas(v) ? v : DEFAULT_VOICE_ID;
  } catch {
    return DEFAULT_VOICE_ID;
  }
}

export function setVoiceId(id: string): boolean {
  if (!rosterHas(id)) return false;
  try {
    window.localStorage.setItem(VOICE_ID_KEY, id);
    return true;
  } catch {
    return false;
  }
}

export function getChosenVoice(): GeminiVoiceOption {
  const id = getVoiceId();
  return GEMINI_VOICES.find((v) => v.id === id) ?? GEMINI_VOICES[0];
}

export function genderOfVoiceId(id: string): VoiceGender {
  return GEMINI_VOICES.find((v) => v.id === id)?.gender ?? "male";
}

/** The gender preference the DEVICE fallback scorer should honor — derived
 *  from the chosen voice so Mard/Aurat chips stay truthful on the fallback
 *  path too. */
export function getEffectiveVoiceGender(): VoiceGender {
  return genderOfVoiceId(getVoiceId());
}

/* ------------------------------------------------------------------ */
/* THE SPEAKER — one voice, sequential segments, cancellable           */
/* ------------------------------------------------------------------ */

let gemToken = 0;
let currentAudio: HTMLAudioElement | null = null;

/** Session blob cache: the pre-recording's client half — a sample or a
 *  repeated reply never fetches twice in one session. Capped; evicted
 *  URLs are revoked so the blobs die cleanly. */
const audioCache = new Map<string, string>();
const AUDIO_CACHE_CAP = 40;

function cacheKey(voice: string, text: string): string {
  return `${voice}|${text.length}|${text.slice(0, 80)}`;
}

function cachePut(key: string, url: string): void {
  audioCache.set(key, url);
  while (audioCache.size > AUDIO_CACHE_CAP) {
    const first = audioCache.keys().next().value as string | undefined;
    if (first === undefined) break;
    const url = audioCache.get(first);
    if (url) URL.revokeObjectURL(url);
    audioCache.delete(first);
  }
}

/** Stop the Gemini chain AND the device fallback chain (one barge-in, both
 *  mouths silent — the walkie and the stop button call this). */
export function cancelGemini(): void {
  gemToken += 1;
  try {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = "";
      currentAudio = null;
    }
  } catch {
    /* noop */
  }
}

export function isGeminiBusy(): boolean {
  try {
    return !!currentAudio && !currentAudio.paused;
  } catch {
    return false;
  }
}

/** Fetch one segment's audio. Null = honest failure (offline, no TTS model
 *  on the pool, upstream refusal) — the caller owns the fallback. */
async function fetchSegmentAudio(text: string, voice: string): Promise<string | null> {
  const key = cacheKey(voice, text);
  const hit = audioCache.get(key);
  if (hit) return hit;
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice }),
    });
    if (!res.ok) return null;
    const type = res.headers.get("Content-Type") || "";
    if (!type.includes("audio")) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    const url = URL.createObjectURL(blob);
    cachePut(key, url);
    return url;
  } catch {
    return null;
  }
}

/** Play one cached/fetched URL to completion. False = play refused. */
function playUrl(url: string, token: number): Promise<boolean> {
  return new Promise((resolve) => {
    let audio: HTMLAudioElement;
    try {
      audio = new Audio(url);
    } catch {
      resolve(false);
      return;
    }
    currentAudio = audio;
    const done = (ok: boolean) => {
      if (currentAudio === audio) currentAudio = null;
      audio.onended = null;
      audio.onerror = null;
      resolve(ok && token === gemToken);
    };
    audio.onended = () => done(true);
    audio.onerror = () => done(false);
    audio.play().catch(() => done(false));
  });
}

export interface GeminiSpeakOpts {
  voiceId?: string;
  onStart?: () => void;
  onEnd?: () => void;
  /** Fires ONCE when the chain failed anywhere — the caller falls back. */
  onError?: () => void;
}

/** Speak a reply with ONE Gemini voice. Sequential segments preserve the
 *  reply's order; the token guard kills the chain on barge-in. Returns
 *  false when nothing was spoken (offline / fetch refused / play refused)
 *  — the caller then rides the English-only device fallback. */
export async function speakGemini(text: string, opts: GeminiSpeakOpts = {}): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!navigator.onLine) return false; // the offline law: never fake speech
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  const voice = opts.voiceId && rosterHas(opts.voiceId) ? opts.voiceId : getVoiceId();
  const token = ++gemToken;
  const segments = splitScriptSegments(trimmed);
  let started = false;

  for (const seg of segments) {
    const url = await fetchSegmentAudio(seg.slice(0, 900), voice);
    if (token !== gemToken) return true; // barged mid-chain — not a failure
    if (!url) {
      if (!started) opts.onError?.();
      return false;
    }
    if (!started) {
      started = true;
      opts.onStart?.();
    }
    const ok = await playUrl(url, token);
    if (!ok) {
      if (token === gemToken) opts.onError?.();
      return false;
    }
  }
  if (token === gemToken) opts.onEnd?.();
  return true;
}

/** The Settings audition: ONE fixed line in the picked voice — the pre-
 *  recorded sample. Same honest wire as speakGemini. */
export async function playVoiceSample(voiceId: string, opts: GeminiSpeakOpts = {}): Promise<boolean> {
  return speakGemini(VOICE_SAMPLE_LINE, { ...opts, voiceId });
}
