/**
 * voicePick — THE DEVICE FALLBACK SCORER (#91 rewrite of #88).
 *
 * USER MANDATE (verbatim): "...the accent is fucked up ... selection the mard
 * option doesn't do a single thing and also remove hindi and sindhi from
 * voice completely."
 *
 * #91 DEMOTION: this engine is no longer the app's voice — geminiVoice.ts
 * is (one Gemini prebuilt voice per reply, fetched as real audio). This
 * module is the HONEST OFFLINE FALLBACK for when Gemini audio cannot load,
 * and it is CLEANER than it ever was:
 *
 * - HINDI AND SINDHI VOICES ARE BANNED — completely. The old Urdu tier was
 *   really a Hindi voice (same script) and the Sindhi tier sat right under
 *   it; that is the accent the teacher heard after the "male for a single
 *   second" (the Roman segment rode an English male, then the hi/sd ladder
 *   dumped the Urdu segment onto a Hindi female). The ladder is gone: an
 *   Urdu-script segment tries a genuine ur-PK/ur-IN device voice and then
 *   falls to English — hi-IN/sd-PK/skr voices are hard-blocked BEFORE
 *   scoring and can never win, on any device, ever.
 * - THE GENDER STILL WORKS on the fallback: callers pass the teacher's
 *   effective gender (derived from her chosen Gemini voice — one source,
 *   the sd_voice_id; the old separate sd_voice_gender storage is gone) and
 *   the scorer ranks English male/female name tables accordingly.
 * - THE SEGMENTER STAYS: geminiVoice uses it to chunk replies into
 *   ≤900-char TTS requests and the fallback keeps the same grouping so
 *   both mouths read a reply in the same order.
 *
 * ONE module, THREE consumers (anti-silo): lib/voice.ts speak() (auto-speak
 * + reply speaker fallback), and the voice pickers (the live voice rides
 * fallback), SettingsModal (the device-fallback demo when Gemini audio is
 * unavailable). The primary mouth lives in backend/app/api/tts.py +
 * app/voices.py; the relay's voice is the teacher's OWN pick (X-Call-Voice).
 */

export type VoiceGender = "male" | "female";

/* ------------------------------------------------------------------ */
/* THE NAME TABLES — voices that actually ship on teacher devices.      */
/* Matched case-insensitively by substring.                             */
/* ------------------------------------------------------------------ */

/** Known MALE voice name fragments — ENGLISH + genuine-Urdu only. The
 *  Hindi/Sindhi male names (madhur, hemant…) are gone with their tier. */
const MALE_NAMES = [
  // Genuine Urdu males (Windows: Asad; community packs)
  "asad", // Microsoft Asad — Urdu (Pakistan), male
  "shakeel", // community Urdu packs
  // English males across platforms
  "uk english male", // Chrome desktop
  "male", // any name carrying "male" (Chrome names it explicitly)
  "daniel", // iOS/Mac Daniel — UK male
  "george", // Microsoft George — UK male
  "guy", // Microsoft Guy Online — US male
  "david", // Microsoft David — US male
  "mark", // Microsoft Mark — US male
  "alex", // Mac Alex — US male
  "fred", // iOS Fred — US male
  "aaron",
  "arthur", // Microsoft Arthur — UK male
  "ryan", // Microsoft Ryan Online — UK male
  "christopher", // Microsoft Christopher — US male
  "eric", // Microsoft Eric — US male
  "brian", // Microsoft Brian Online
  "liam",
  "emil", // Android/Chrome some regions
  "rishi", // iOS Rishi — Indian English, male
  "ravi", // legacy Microsoft Ravi — India, male
];

/** Known FEMALE voice name fragments — ENGLISH + genuine-Urdu only. The
 *  Hindi entries (uzma was urdu-female so it stays honest, heera/kalpana/
 *  neerja/swara/lekha/Google हिन्दी are deleted with their tier). */
const FEMALE_NAMES = [
  "uzma", // Microsoft Uzma — Urdu (Pakistan), female
  "zira", // Microsoft Zira — US female
  "aria", // Microsoft Aria Online — US female
  "jenny", // Microsoft Jenny Online — US female
  "michelle",
  "ana", // Microsoft Ana
  "hazel", // Microsoft Hazel — UK female
  "susan",
  "samantha", // iOS Samantha — US female
  "karen", // iOS Karen — AU female
  "moira", // iOS Moira — IE female
  "tessa", // iOS Tessa — SA female
  "veena", // iOS Veena — Indian English female
  "sonia", // Microsoft Sonia Online — UK female
  "libby", // Microsoft Libby
  "female", // any name carrying "female" (Chrome names it explicitly)
];

/** Quality boosters — the natural/online voices sound human. */
const QUALITY_WORDS = ["natural", "online", "enhanced", "premium", "neural"];

function nameHas(name: string, table: string[]): boolean {
  const n = name.toLowerCase();
  return table.some((frag) => n.includes(frag.toLowerCase()));
}

/* ------------------------------------------------------------------ */
/* THE SCORER                                                          */
/* ------------------------------------------------------------------ */

export type PickedVoice = {
  voice: SpeechSynthesisVoice | null;
  /** The BCP-47 lang the utterance should carry even when no voice won. */
  lang: string;
  /** Pitch shaping: 0.85 deepens a female/unknown Urdu-tier fallback. */
  pitch: number;
  /** Why this pick — surfaced in console + Settings for honest debugging. */
  reason: string;
};

/**
 * Score one text segment against the device's voices and pick the winner.
 * `isUrduScript` = the segment contains Arabic-block letters. Hindi and
 * Sindhi voices are BANNED (#91) — they are filtered before scoring and
 * can never win, no matter what the device ships.
 */
export function pickVoiceFor(
  text: string,
  opts?: { gender?: VoiceGender; voices?: SpeechSynthesisVoice[] }
): PickedVoice {
  const gender = opts?.gender ?? "male"; // callers pass the teacher's effective gender
  const isUrduScript = /[\u0600-\u06FF]/.test(text);
  const lang = isUrduScript ? "ur-PK" : "en-IN";
  const out = (voice: SpeechSynthesisVoice | null, pitch: number, reason: string): PickedVoice => ({
    voice,
    lang,
    pitch,
    reason,
  });
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return out(null, 1, "no-tts");
  }
  const voices = (opts?.voices ?? window.speechSynthesis.getVoices() ?? [])
    .filter(Boolean)
    // THE COMPLETE BAN (#91): Hindi and Sindhi voices never speak again —
    // not as a tier, not as a fallback, not by accident. hi-* / sd-* /
    // skr (Saraiki) are filtered BEFORE any scoring.
    .filter((v) => {
      const l = (v.lang || "").replace("_", "-").toLowerCase();
      return !(l.startsWith("hi") || l.startsWith("sd") || l.startsWith("skr"));
    });
  if (!voices.length) return out(null, 1, "no-voices");

  // Language tiers: the FIRST list whose tier has any voice wins the tier.
  // The old ur→sd→hi→fa ladder is DELETED — an Urdu-script segment tries
  // a genuine Urdu voice and then honestly falls to English (which reads
  // Urdu script badly — but the primary Gemini mouth handles the good
  // case; this ladder only runs when Gemini audio cannot load).
  const tiers: string[][] = isUrduScript
    ? [
        ["ur-PK", "ur-IN", "ur"], // genuine Urdu only — no stand-ins
        ["en-IN", "en"], // the honest English fallback
      ]
    : [
        ["en-PK", "en-IN"], // Indian/Pakistani English — the natural accent
        ["en-GB"], // UK
        ["en-US", "en-AU", "en"], // the rest of English
      ];

  let tierLimit = 100;
  let tierIdx = 0;
  let pool: SpeechSynthesisVoice[] = [];
  for (; tierIdx < tiers.length; tierIdx++) {
    pool = voices.filter((v) => {
      const l = (v.lang || "").replace("_", "-").toLowerCase();
      return tiers[tierIdx].some((w) => l.startsWith(w.toLowerCase()));
    });
    if (pool.length) {
      tierLimit = 100 - tierIdx * 15;
      break;
    }
  }
  if (!pool.length) return out(null, 1, "no-lang-match");

  const score = (v: SpeechSynthesisVoice): { s: number; why: string } => {
    let s = tierLimit;
    const why: string[] = [];
    const male = nameHas(v.name, MALE_NAMES);
    const female = !male && nameHas(v.name, FEMALE_NAMES);
    if (male) {
      s += gender === "male" ? 60 : 5;
      why.push("male-name");
    } else if (female) {
      s += gender === "female" ? 60 : -45;
      why.push("female-name");
    } else {
      // unknown gender: a nudge toward the chosen side via pitch, not score
      why.push("unknown-gender");
    }
    if (QUALITY_WORDS.some((q) => v.name.toLowerCase().includes(q))) {
      s += 12;
      why.push("hq");
    }
    if (v.default) s += 4;
    return { s, why: why.join("+") };
  };

  const ranked = pool
    .map((v) => ({ v, ...score(v) }))
    .sort((a, b) => b.s - a.s);
  const win = ranked[0];
  // THE PITCH HACK IS GONE (#91): the 0.85 deepening existed to disguise a
  // Hindi female stand-in as a male — the stand-ins are banned now, so the
  // fallback speaks honestly at natural pitch.
  return out(win.v, 1, `${win.why}@tier${tierIdx}`);
}

/* ------------------------------------------------------------------ */
/* THE SEGMENTER — one reply, many tongues                             */
/* ------------------------------------------------------------------ */

/** Split into speakable sentences (Latin and Arabic-block punctuation both
 *  respected); groups consecutive same-script fragments so short Roman
 *  words inside an Urdu sentence don't thrash voices mid-sentence. */
export function splitScriptSegments(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  // Sentence split on ., !, ?, ۔, ، boundaries followed by space/end.
  const sentences = clean
    .split(/(?<=[.!?۔])\s+|(?<=[۔])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const segments: string[] = [];
  for (const s of sentences) {
    const urdu = /[\u0600-\u06FF]/.test(s);
    if (segments.length) {
      const lastUrdu = /[\u0600-\u06FF]/.test(segments[segments.length - 1]);
      if (urdu === lastUrdu) {
        segments[segments.length - 1] += " " + s;
        continue;
      }
    }
    segments.push(s);
  }
  return segments.length ? segments : [clean];
}

/* ------------------------------------------------------------------ */
/* THE SPEAKER — bilingual, cancellable, token-guarded                 */
/* ------------------------------------------------------------------ */

export type SpeakHandle = { token: number };

let speakToken = 0;

/** Speak text with the chosen gender across script segments. Returns false
 *  when the device cannot speak (the honest wire). `onStart`/`onEnd` fire
 *  around the WHOLE chain (all segments), matching the old single-utterance
 *  callbacks. */
export function speakBilingual(
  text: string,
  opts?: {
    gender?: VoiceGender;
    rate?: number;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    opts?.onError?.();
    return false;
  }
  const synth = window.speechSynthesis;
  cancelSpeak();
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  const token = ++speakToken;
  const segments = splitScriptSegments(trimmed);
  let started = false;
  let pending = segments.length;
  let failed = false;

  const finish = (err: boolean) => {
    if (token !== speakToken) return; // barged or cancelled
    if (err) failed = true;
    pending -= 1;
    if (pending > 0) return;
    if (failed) opts?.onError?.();
    else opts?.onEnd?.();
  };

  for (const seg of segments) {
    const u = new SpeechSynthesisUtterance(seg.slice(0, 600));
    const pick = pickVoiceFor(seg, { gender: opts?.gender });
    u.lang = pick.lang;
    if (pick.voice) u.voice = pick.voice;
    u.rate = opts?.rate ?? 0.97;
    u.pitch = pick.pitch;
    u.onstart = () => {
      if (token !== speakToken) return;
      if (!started) {
        started = true;
        opts?.onStart?.();
      }
    };
    u.onend = () => finish(false);
    u.onerror = () => finish(true);
    // Queue — speechSynthesis speaks segments in order; cancel() in
    // cancelSpeak() kills the whole chain on barge-in.
    synth.speak(u);
  }
  return true;
}

/** Kill the whole chain (barge-in, unmount, stop button). */
export function cancelSpeak(): void {
  speakToken += 1;
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* noop */
  }
}

/** The current speak chain token (0 = nothing alive). */
export function currentSpeakToken(): number {
  return speakToken;
}
