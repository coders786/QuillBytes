/**
 * voice — THE UNIVERSAL VOICE (#73, fresh numbered order reopening the mic
 * that #64 retired on its explicit order: "make the voice system universal
 * and give it all functions to call and a whole user frictionless
 * experience of UI to user. ensure that it works.").
 *
 * THE LAWS:
 * - UNIVERSAL SURFACES: one engine, everywhere input happens — the
 *   composer (hero + chat), the onboarding wizard's text questions, and
 *   Quill's REPLY readable aloud on every message. One vocabulary, one
 *   language map, one honest error set.
 * - ZERO SERVER, ZERO KEYS: the browser's own Web Speech API carries STT
 *   and TTS. No Gemini spend, no new backend surface, nothing that can
 *   502 a turn. Chrome/Edge/Safari speak; Firefox honestly does not —
 *   and the UI HIDES the mic there instead of showing a dead button.
 * - THE PROFILE DRIVES THE TONGUE (#72 tie-in): the wizard's medium
 *   answer (English/Urdu/Sindhi) selects the recognition language. A
 *   one-tap chip row overrides it live mid-listening.
 * - COMMANDS ARE EXACT-MATCH ONLY: "bhej do", "naya chat", "madad",
 *   "settings kholen", "sawal kholen", "band karo" fire the app's
 *   functions ONLY when the final transcript IS the command (trim, lower,
 *   punctuation-stripped, optional "quill" prefix). Dictation can never
 *   misfire a function by accident.
 * - THE MIC NEVER LIES: unsupported browser -> no mic button at all;
 *   denied permission -> the honest Roman Urdu card with the fix;
 *   silence -> "kuch sunayi nahi diya"; every state visible, nothing
 *   sticky-broken (the #64 dead-mic lesson).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

// THE GEMINI MOUTH (#91): speak() rides geminiVoice (one chosen Gemini
// prebuilt voice per reply, real audio from /api/tts) with THIS module's
// English-only device scorer as the honest fallback; the auto-speak
// preference stays here. The device scorer itself lives in voicePick.
import { speakBilingual, cancelSpeak } from "@/lib/voicePick";
import { speakGemini, cancelGemini, isGeminiBusy, getEffectiveVoiceGender } from "@/lib/geminiVoice";

// ---------------------------------------------------------------------------
// support detection — lazily read at CALL time (never cached at module load:
// tests, mocks and webviews can appear mid-session)
// ---------------------------------------------------------------------------

export function voiceSttSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as any;
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function voiceTtsSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

// ---------------------------------------------------------------------------
// the language map — the wizard's medium answer drives it
// ---------------------------------------------------------------------------

export type VoiceLang = "urdu" | "english" | "sindhi";

export const VOICE_LANGS: {
  key: VoiceLang;
  label: string;
  codes: string[]; // tried in order; the first the engine accepts wins
}[] = [
  // THE COMPLETE BAN (#91): Hindi is gone from the LISTENING chains too —
  // Urdu dictation rides genuine Urdu recognizers only.
  { key: "urdu", label: "اردو", codes: ["ur-PK", "ur-IN"] },
  { key: "english", label: "English", codes: ["en-PK", "en-IN", "en-US"] },
  { key: "sindhi", label: "سنڌي", codes: ["sd-PK", "sd-IN"] },
];

/** The Teacher Context medium (an #72 stored KEY or a learned free text)
 *  maps onto the voice tongue; anything unknown falls back to Urdu. */
export function voiceLangFromMedium(medium?: string | null): VoiceLang {
  const m = String(medium || "").trim().toLowerCase();
  if (m.startsWith("eng")) return "english";
  if (m.startsWith("sin")) return "sindhi";
  return "urdu";
}

export function langCodesFor(lang: VoiceLang): string[] {
  return VOICE_LANGS.find((l) => l.key === lang)?.codes ?? ["ur-PK"];
}

export function langLabel(lang: VoiceLang): string {
  return VOICE_LANGS.find((l) => l.key === lang)?.label ?? lang;
}

// ---------------------------------------------------------------------------
// the engine — one instance per listening surface
// ---------------------------------------------------------------------------

export interface VoiceStartOptions {
  lang: VoiceLang;
  /** Fires live while the teacher speaks (the composer preview). */
  onInterim?: (text: string) => void;
  /** Fires once when a phrase settles — the moment text lands. */
  onFinal: (text: string) => void;
  /** Honest failure — the message is already Roman-Urdu teacher-facing. */
  onError: (message: string, code: string) => void;
  /** The mic closed itself (silence timeout / engine end) — not an error. */
  onEnd?: () => void;
}

type RecognitionHandle = {
  stop: () => void;
  abort: () => void;
};

export class VoiceEngine {
  private handle: RecognitionHandle | null = null;
  private active = false;

  get listening(): boolean {
    return this.active;
  }

  start(opts: VoiceStartOptions): boolean {
    if (this.active) return true;
    const w = window as any;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      opts.onError("Is browser mein bol kar likhna nahi chalta — Chrome ya Safari try karein.", "unsupported");
      return false;
    }
    // LAZY CONSTRUCTION: the recognition object is built at tap time, so a
    // permission prompt, a mock, or a webview that appeared late all work.
    let rec: any;
    try {
      rec = new Ctor();
    } catch {
      opts.onError("Mic shuru nahi ho saka — dobara koshish karein.", "construct");
      return false;
    }
    const codes = langCodesFor(opts.lang);
    rec.lang = codes[0];
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    const tryCode = (i: number) => {
      rec.lang = codes[Math.min(i, codes.length - 1)];
      try {
        rec.start();
      } catch {
        opts.onError("Mic dobara shuru nahi ho saka — ek dafa dabayein.", "start");
        this.active = false;
      }
    };

    rec.onstart = () => {
      this.active = true;
    };
    rec.onresult = (e: any) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = String(r[0]?.transcript ?? "").trim();
        if (!t) continue;
        if (r.isFinal) {
          this.active = false;
          try {
            rec.stop();
          } catch {
            /* already closing */
          }
          opts.onFinal(t);
          return;
        }
        interim = `${interim} ${t}`.trim();
      }
      if (interim) opts.onInterim?.(interim);
    };
    rec.onerror = (e: any) => {
      const code = String(e?.error ?? "unknown");
      this.active = false;
      // language-not-supported is RETRYABLE: the next code in the chain
      // (e.g. sd-PK missing on this browser -> sd-IN) still speaks
      // the teacher's tongue well enough to be useful.
      if (code === "language-not-supported" || code === "bad-language") {
        const next = codes.indexOf(rec.lang) + 1;
        if (next < codes.length) {
          tryCode(next);
          return;
        }
        opts.onError("Ye zubaan is browser mein nahi sun sakti — doosri zubaan chunein.", code);
        return;
      }
      if (code === "aborted" || code === "no-speech") {
        opts.onError("Kuch sunayi nahi diya — thora qareeb bol kar dobara dabayein.", code);
        opts.onEnd?.();
        return;
      }
      if (code === "not-allowed" || code === "service-not-allowed") {
        opts.onError(
          "Mic ki ijazat nahi hai — browser ke address bar ke mic icon se allow karein, phir dobara dabayein.",
          code
        );
        opts.onEnd?.();
        return;
      }
      if (code === "audio-capture") {
        opts.onError("Mic nahi mila — device ka mic check karein.", code);
        opts.onEnd?.();
        return;
      }
      if (code === "network") {
        opts.onError("Mic service tak internet nahi pahunch raha — net check karein.", code);
        opts.onEnd?.();
        return;
      }
      opts.onError("Mic mein thori si gadbad aayi — dobara koshish karein.", code);
      opts.onEnd?.();
    };
    rec.onend = () => {
      if (this.active) {
        // continuous=false engines fire onend after a final result was
        // already delivered; anything reaching here without a final is a
        // quiet close, not an error.
        this.active = false;
        opts.onEnd?.();
      }
      this.handle = null;
    };

    this.handle = {
      stop: () => {
        try {
          rec.stop();
        } catch {
          /* noop */
        }
      },
      abort: () => {
        try {
          rec.abort();
        } catch {
          /* noop */
        }
      },
    };
    tryCode(0);
    return true;
  }

  stop(): void {
    this.active = false;
    this.handle?.stop();
    this.handle?.abort();
    this.handle = null;
  }
}

// ---------------------------------------------------------------------------
// the command grammar — EXACT match only (the dictation-safety law)
// ---------------------------------------------------------------------------

export type VoiceCommand =
  | "new_chat"
  | "send"
  | "help"
  | "settings"
  | "profile"
  | "stop";

const COMMANDS: { kind: VoiceCommand; phrases: string[] }[] = [
  { kind: "new_chat", phrases: ["naya chat", "naya paper", "new chat", "naya page", "quill naya chat", "quill naya paper"] },
  { kind: "send", phrases: ["bhej do", "bhejo", "send karo", "message bhejein", "bhej dein", "quill bhej do", "send"] },
  { kind: "help", phrases: ["madad", "madad chahiye", "help", "quill madad"] },
  { kind: "settings", phrases: ["settings", "settings kholen", "settings kholo", "quill settings"] },
  { kind: "profile", phrases: ["sawal kholen", "profile kholen", "profile sawal", "quill sawal kholen"] },
  { kind: "stop", phrases: ["band karo", "band karein", "chup ho jao", "quill band karo", "stop"] },
];

export function matchVoiceCommand(raw: string): VoiceCommand | null {
  const t = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?,؛،]+$/g, "")
    .replace(/\s+/g, " ");
  if (!t) return null;
  for (const c of COMMANDS) {
    if (c.phrases.includes(t)) return c.kind;
  }
  return null;
}

// ---------------------------------------------------------------------------
// TTS — Quill reads his words aloud (the reply speaker + auto-speak)
// ---------------------------------------------------------------------------

const AUTOSPEAK_KEY = "sd_voice_autospeak";

export function getAutoSpeak(): boolean {
  try {
    return window.localStorage.getItem(AUTOSPEAK_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAutoSpeak(on: boolean): boolean {
  try {
    window.localStorage.setItem(AUTOSPEAK_KEY, on ? "1" : "0");
    return true;
  } catch {
    return false;
  }
}

let speakingToken = 0;

/** Speak a chunk of Quill's words — THE GEMINI MOUTH (#91): the reply is
 *  spoken by the teacher's chosen Gemini prebuilt voice (one voice end-to-
 *  end, real audio from /api/tts, the pick that Settings → Awaaz actually
 *  changes). When Gemini audio cannot load (offline, no TTS model on the
 *  pool, play refused) the honest device fallback takes over — English
 *  voices only, gender derived from the chosen voice, Hindi/Sindhi banned.
 *  Returns true when the chain was accepted (async from here); false only
 *  when nothing can speak at all. */
export function speak(text: string): boolean {
  if (!voiceTtsSupported() || !text.trim()) return false;
  const token = ++speakingToken;
  void speakGemini(text, {
    onStart: () => {
      /* the chain started — nothing extra to do here */
    },
    onEnd: () => {
      if (token === speakingToken) speakingToken = 0;
    },
    onError: () => {
      if (token !== speakingToken) return; // barged — never fall back
      speakingToken = 0;
      // THE HONEST FALLBACK: the English-only device voice (gender from
      // the chosen Gemini voice) — one accepted chain, never two mouths
      // fighting for the same sentence.
      speakBilingual(text, { gender: getEffectiveVoiceGender() });
    },
  });
  return true;
}

export function stopSpeaking(): void {
  speakingToken = 0;
  cancelGemini(); // the Gemini mouth stops first
  cancelSpeak(); // and the device fallback chain with it
}

export function isSpeaking(): boolean {
  if (!voiceTtsSupported()) return false;
  if (isGeminiBusy()) return true;
  try {
    return window.speechSynthesis.speaking || speakingToken !== 0;
  } catch {
    return false;
  }
}
