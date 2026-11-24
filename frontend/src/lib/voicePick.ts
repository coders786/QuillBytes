/**
 * voicePick — THE MALE BILINGUAL VOICE (#88).
 *
 * USER MANDATE (verbatim): "quill should be bilingual and have a male voice.
 * currently it has female pre coded hindi voices in call."
 *
 * THE ROOT CAUSE this module kills: both old TTS paths (the walkie's
 * speakDevice and the auto-speak speak()) picked the FIRST device voice
 * matching a language prefix — zero gender awareness — and the Urdu want-list
 * contained "hi-IN", so on the phones Pakistani teachers actually hold, the
 * first Hindi FEMALE voice (Google हिन्दी / Microsoft Uzma / Heera) won every
 * time. The relay leg had no speech_config at all, so even the premium
 * Gemini-native voice was Google's female default.
 *
 * THE LAWS HERE:
 *  - MALE FIRST: every device voice is scored — language tier by script,
 *    gender by known voice names (a curated male/female name table for the
 *    voices that actually ship on Windows / Android / iOS / Chrome), quality
 *    boost for Natural/Online/Enhanced voices. The teacher's gender choice
 *    (Mard/Aurat in Settings → Awaaz) flips the table; MALE IS THE DEFAULT.
 *  - BILINGUAL BY CONSTRUCTION: a reply is split into script segments
 *    (Urdu-script sentences vs Latin/Roman sentences); each segment is
 *    spoken with its OWN best voice — Urdu script gets the ur/sd tier,
 *    Roman Urdu/English gets the Indian/UK English tier. One reply, two
 *    tongues, each sounding native — never one Hindi voice reading both.
 *  - THE DEEPENING FALLBACK: when only a known-female or gender-unknown
 *    voice exists for the Urdu tier, the pitch drops to 0.85 — audibly
 *    deeper, honest about being a fallback (the Settings line says the
 *    device decides when it has no male voice).
 *
 * ONE module, THREE consumers (anti-silo): lib/voice.ts speak() (auto-speak
 * + reply speaker), lib/call.ts speakDevice() (the walkie), SettingsModal
 * (the Mard/Aurat chips + the test button). The relay's male voice lives in
 * backend/app/api/call.py (SD_CALL_VOICE, default Charon).
 */

export type VoiceGender = "male" | "female";

const GENDER_KEY = "sd_voice_gender";

/** The teacher's voice-gender choice. Default MALE (the #88 mandate). */
export function getVoiceGender(): VoiceGender {
  try {
    return window.localStorage.getItem(GENDER_KEY) === "female" ? "female" : "male";
  } catch {
    return "male";
  }
}

export function setVoiceGender(g: VoiceGender): boolean {
  try {
    window.localStorage.setItem(GENDER_KEY, g === "female" ? "female" : "male");
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* THE NAME TABLES — voices that actually ship on teacher devices.      */
/* Matched case-insensitively by substring.                             */
/* ------------------------------------------------------------------ */

/** Known MALE voice name fragments (Urdu/Hindi first — the scarce ones). */
const MALE_NAMES = [
  // Urdu / Hindi males (Windows: Asad & Madhur & Hemant; iOS: none for ur)
  "asad", // Microsoft Asad — Urdu (Pakistan), male
  "madhur", // Microsoft Madhur — Hindi, male
  "hemant", // Microsoft Hemant — Hindi, male
  "rishi", // iOS Rishi — Indian English, male
  "ravi", // legacy Microsoft Ravi — India, male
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
  "abdullah", // some Arabic-region packs ship male names usable for urdu
  "shakeel", // community Urdu packs
  "naayif", // legacy Arabic male
  "majed", // iOS Majed — Arabic male (reads Urdu script passably)
];

/** Known FEMALE voice name fragments — deprioritized unless chosen. */
const FEMALE_NAMES = [
  "uzma", // Microsoft Uzma — Urdu (Pakistan), female (the old default!)
  "heera", // Microsoft Heera — Hindi, female
  "kalpana", // Microsoft Kalpana — Hindi, female
  "neerja", // Microsoft Neerja Online — Hindi, female
  "swara", // Microsoft Swara — Hindi, female
  "lekha", // Android Google Lekha — Hindi, female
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
  "Google हिन्दी", // Android Google Hindi — female
  "हिन्दी",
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
 * `isUrduScript` = the segment contains Arabic-block letters.
 */
export function pickVoiceFor(
  text: string,
  opts?: { gender?: VoiceGender; voices?: SpeechSynthesisVoice[] }
): PickedVoice {
  const gender = opts?.gender ?? getVoiceGender();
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
  const voices = (opts?.voices ?? window.speechSynthesis.getVoices() ?? []).filter(Boolean);
  if (!voices.length) return out(null, 1, "no-voices");

  // Language tiers: the FIRST list whose tier has any voice wins the tier.
  const tiers: string[][] = isUrduScript
    ? [
        ["ur-PK", "ur-IN", "ur"], // true Urdu
        ["sd-PK", "sd", "skr"], // Sindhi reads Urdu script passably
        ["hi-IN", "hi"], // Hindi tier — same script, accented but honest
        ["fa", "ar"], // Persian/Arabic — last script-mate resort
        ["en-IN", "en"], // an English voice reading Urdu script is worst
      ]
    : [
        ["en-PK", "en-IN"], // Indian/Pakistani English — the natural accent
        ["en-GB"], // UK
        ["en-US", "en-AU", "en"], // the rest of English
        ["ur", "hi"], // Roman Urdu fallback: an ur/hi voice reading Latin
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
  const winMale = nameHas(win.v.name, MALE_NAMES);
  const winFemale = !winMale && nameHas(win.v.name, FEMALE_NAMES);
  // THE DEEPENING FALLBACK: female/unknown voices on the Urdu tier (and the
  // Hindi/Sindhi stand-in tiers) get deepened unless a female voice is wanted.
  const deepNeeded =
    gender === "male" &&
    !winMale &&
    (isUrduScript || winFemale) &&
    tierIdx >= (isUrduScript ? 1 : 2); // true ur-PK male needs no deepening
  const pitch = deepNeeded ? 0.85 : gender === "female" && winFemale ? 1.05 : 1;
  return out(win.v, pitch, `${win.why}@tier${tierIdx}`);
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

/** A short bilingual demo sentence for the Settings test button — one
 *  Urdu-script segment + one Roman segment so the teacher HEARS both
 *  tongues with the chosen gender in one tap. */
export const VOICE_TEST_SENTENCE =
  "آپ کہاں ہیں محترم؟ Main bilkul theek hoon — aap ka test paper tayyar hai!";
