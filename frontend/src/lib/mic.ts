/**
 * mic.ts — THE MIC CAPTURE ENGINE (#77).
 *
 * THE DIAGNOSIS THAT SHAPED THIS FILE (user, all devices: "mic is not
 * sending voice to internet"): the old mic was the browser's
 * SpeechRecognition — every word left for Google's speech servers, and on
 * the teacher's network that hop dies ("network" error, every device, same
 * network). The relay now goes where the app's own traffic already goes:
 * OUR backend → Gemini, which demonstrably works in Pakistan.
 *
 * THIS ENGINE (universal, zero cloud dependency in the browser):
 *   getUserMedia → AudioContext meter → MediaRecorder → one clip Blob.
 * Works in Chrome, Edge, Firefox and Safari. The permission prompt is the
 * browser's own honest one. No SpeechRecognition anywhere — the "network"
 * class of failures is gone by construction.
 *
 * THE AUTOMATIC TONGUE: no language picker lives here (user mandate:
 * "intelligent language detection … like general mic ai"). The clip is
 * transcribed server-side with auto-detection — the teacher just speaks.
 */

export interface MicCaptureHandle {
  /** Stop capture and flush the clip → onClip fires (once). */
  stop: () => void;
  /** Hard kill — no clip is delivered (used on unmount / hard cancel). */
  abort: () => void;
}

export interface MicCaptureOptions {
  /** Live 0..1 loudness — the proof the mic is truly alive. */
  onLevel: (level: number) => void;
  /** The finished clip (webm/mp4) with its mime type. */
  onClip: (blob: Blob, mime: string) => void;
  /** Honest failure: {msg, code} for the error card. */
  onError: (msg: string, code: string) => void;
  /** Hard ceiling (ms) — default 20s, a phrase is never longer. */
  maxMs?: number;
}

function pickMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
    "audio/aac",
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      /* keep looking */
    }
  }
  return ""; // the browser's default container — still fine
}

/** THE HONEST HIDE: no capture stack → no mic button (the #64 lesson). */
export function micCaptureSupported(): boolean {
  try {
    return (
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== "undefined"
    );
  } catch {
    return false;
  }
}

export async function startMicCapture(opts: MicCaptureOptions): Promise<MicCaptureHandle> {
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let ctx: AudioContext | null = null;
  let raf = 0;
  let timer = 0;
  let done = false;
  let hardKill = false;

  const cleanupMeter = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (timer) window.clearTimeout(timer);
    timer = 0;
    try {
      ctx?.close();
    } catch {
      /* already closed */
    }
    ctx = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (e: unknown) {
    const err = e as { name?: string; message?: string };
    const name = err?.name || "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      opts.onError(
        "Mic ki ijazat nahi hai — browser ke address bar ke mic icon se Allow karein, phir dobara dabayein.",
        "not-allowed"
      );
    } else if (name === "NotFoundError" || name === "OverconstrainedError") {
      opts.onError("Mic nahi mila — device ka mic check karein.", "no-device");
    } else {
      opts.onError(
        "Mic shuru nahi ho saka — dobara koshish karein.",
        name || "unknown"
      );
    }
    throw new Error(name || "mic-start-failed");
  }

  // THE VU METER — one rAF loop, zero React renders: the caller paints.
  try {
    ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (!ctx) return;
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = Math.abs(buf[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      opts.onLevel(Math.min(1, peak * 1.6));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  } catch {
    /* metering is a courtesy — capture continues without it */
  }

  const mime = pickMime();
  try {
    recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  } catch {
    cleanupMeter();
    opts.onError("Mic shuru nahi ho saka — dobara koshish karein.", "recorder");
    throw new Error("recorder-failed");
  }

  const chunks: BlobPart[] = [];
  const realMime = recorder.mimeType || mime || "audio/webm";

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  /** The one finish path: a live recorder is STOPPED first — onstop owns
   *  the flush, so the last slice always rides along (a timer flush that
   *  built the blob directly would lose the tail). */
  const finish = () => {
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        flush();
      }
    } else {
      flush();
    }
  };

  const flush = () => {
    if (done) return;
    done = true;
    cleanupMeter();
    if (hardKill) return; // abort() — no clip by design
    const blob = new Blob(chunks, { type: realMime.split(";")[0] });
    if (!blob.size) {
      opts.onError("Kuch sunayi nahi diya — thora qareeb bol kar dobara dabayein.", "empty");
      return;
    }
    opts.onClip(blob, realMime.split(";")[0]);
  };

  recorder.onstop = () => {
    if (!done) flush();
  };

  recorder.onerror = () => {
    if (done) return;
    done = true;
    cleanupMeter();
    opts.onError("Mic mein thori si gadbad aayi — dobara koshish karein.", "recorder");
  };

  recorder.start(250); // small slices — a stop never loses the head
  const maxMs = Math.max(2000, opts.maxMs ?? 20_000);
  timer = window.setTimeout(() => {
    // THE PHRASE CEILING: silence never traps the mic forever.
    finish();
  }, maxMs);

  return {
    stop: () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      finish();
    },
    abort: () => {
      hardKill = true;
      done = true;
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          /* dying anyway */
        }
      }
      cleanupMeter();
    },
  };
}

/** THE UPLOAD — one POST to our own backend. No Google speech service. */
export async function transcribeClip(
  blob: Blob,
  mime: string,
  extraHeaders: Record<string, string> = {}
): Promise<{ text: string; lang: string }> {
  const fd = new FormData();
  const ext = mime.includes("mp4") || mime.includes("aac") || mime.includes("m4a") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
  fd.append("audio", blob, `clip.${ext}`);
  fd.append("mime", mime);
  const base = process.env.NEXT_PUBLIC_API_URL || "/api";
  const res = await fetch(`${base}/voice/transcribe`, {
    method: "POST",
    headers: { ...extraHeaders },
    body: fd,
  });
  if (!res.ok) {
    let detail = "";
    try {
      const j = await res.json();
      detail = String((j as any)?.detail ?? "");
    } catch {
      /* body-less error is fine */
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }
  const j = (await res.json()) as { text?: string; lang?: string };
  const text = String(j?.text ?? "").trim();
  if (!text) throw new Error("empty-transcript");
  return { text: text.slice(0, 2000), lang: String(j?.lang ?? "un") };
}
