/**
 * MicEngine — microphone capture for Sonar Live.
 * Opens the mic once, exposes a continuous RMS level (for the VAD and the
 * live orb), and records speech into a 16 kHz mono WAV (base64) that the
 * /api/voice/transcribe endpoint accepts.
 */

export type RecordedAudio = { base64: string; ms: number };

const TARGET_RATE = 16000;

export class MicEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private rafId: number | null = null;
  private chunks: Float32Array[] = [];
  private capturing = false;
  private captureStartedAt = 0;
  private levelData: Float32Array = new Float32Array(512);

  /** Fires ~60x/second with mic loudness (0..1 RMS). */
  onLevel: (level: number) => void = () => {};

  get isOpen(): boolean {
    return this.ctx !== null;
  }

  async open(): Promise<void> {
    if (this.ctx) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    type WithWebkit = typeof Window & { webkitAudioContext?: typeof AudioContext };
    const Ctor =
      window.AudioContext ??
      (window as unknown as WithWebkit).webkitAudioContext;
    if (!Ctor) throw new Error("AudioContext not supported");
    this.ctx = new Ctor();
    if (this.ctx.state === "suspended") await this.ctx.resume();

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.levelData = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);

    const tick = () => {
      if (!this.analyser || !this.ctx) return;
      this.analyser.getFloatTimeDomainData(this.levelData as Float32Array<ArrayBuffer>);
      let sum = 0;
      for (let i = 0; i < this.levelData.length; i++) {
        sum += this.levelData[i] * this.levelData[i];
      }
      this.onLevel(Math.sqrt(sum / this.levelData.length));
      this.rafId = this.ctx ? requestAnimationFrame(tick) : null;
    };
    tick();
  }

  startCapture(): void {
    if (!this.ctx || !this.source || this.capturing) return;
    this.chunks = [];
    this.captureStartedAt = Date.now();
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (e: AudioProcessingEvent) => {
      if (!this.capturing) return;
      const input = e.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(input));
    };
    this.source.connect(this.processor);
    // ScriptProcessor only fires when connected to the destination.
    const silence = this.ctx.createGain();
    silence.gain.value = 0;
    this.processor.connect(silence);
    silence.connect(this.ctx.destination);
    this.capturing = true;
  }

  get captureMs(): number {
    return this.capturing ? Date.now() - this.captureStartedAt : 0;
  }

  /** Stop recording and encode to base64 WAV. Returns null on empty capture. */
  async stopCapture(): Promise<RecordedAudio | null> {
    if (!this.ctx) return null;
    this.capturing = false;
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.chunks.length === 0) return null;

    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const merged = new Float32Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    this.chunks = [];

    const nativeRate = this.ctx.sampleRate;
    const resampled = resampleLinear(merged, nativeRate, TARGET_RATE);
    const ms = Math.round((merged.length / nativeRate) * 1000);
    const wavBytes = encodeWav(resampled, TARGET_RATE);
    return { base64: bytesToBase64(wavBytes), ms };
  }

  /** Throw away any in-progress capture. */
  discardCapture(): void {
    this.capturing = false;
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    this.chunks = [];
  }

  async close(): Promise<void> {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.discardCapture();
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
      await this.ctx?.close();
    } catch {
      /* already closed */
    }
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.ctx = null;
  }
}

/* ---------------- audio helpers ---------------- */

function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const outLength = Math.round(input.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = srcIdx - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return new Uint8Array(buffer);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + CHUNK) as unknown as number[]
    );
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
