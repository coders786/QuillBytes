/**
 * workletSrc — THE WORKLET SOURCE, in one place (no "use client" directive:
 * this module is imported by BOTH the client DSP chain and the server route
 * that serves /voice-worklet.js — a "use client" file cannot be imported by
 * a route handler).
 */

export const VOICE_WORKLET_SRC = /* js */ `
class GoluCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this._n = 0;
    this._buf = new Float32Array(2048);
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    for (let i = 0; i < ch.length; i++) {
      this._buf[this._n++] = ch[i];
      if (this._n === 2048) {
        const out = new Float32Array(this._buf);
        this.port.postMessage(out, [out.buffer]);
        this._n = 0;
      }
    }
    return true;
  }
}
registerProcessor('golu-capture', GoluCapture);

class GoluPitch extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{
      name: 'ratio',
      defaultValue: 0.8,
      minValue: 0.5,
      maxValue: 2.0,
      automationRate: 'k-rate',
    }];
  }
  constructor() {
    super();
    this.grain = Math.max(256, Math.round(0.042 * sampleRate));
    this.size = 1 << 15;
    this.mask = this.size - 1;
    this.buf = new Float32Array(this.size);
    this.w = 0;
    this.phases = [0, 0.5];
  }
  process(inputs, outputs, params) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    const inp = inputs[0] && inputs[0][0];
    const ratio = params.ratio.length > 0 ? params.ratio[0] : 0.8;
    const drift = (1 - ratio) / this.grain;
    if (!inp) {
      out.fill(0);
      return true;
    }
    const n = out.length;
    for (let i = 0; i < n; i++) {
      this.buf[this.w] = inp[i];
      let v = 0;
      for (let k = 0; k < 2; k++) {
        let ph = this.phases[k];
        const delay = ph * this.grain;
        const read = this.w - delay;
        const i0 = Math.floor(read);
        const frac = read - i0;
        const s0 = this.buf[i0 & this.mask];
        const s1 = this.buf[(i0 - 1) & this.mask];
        const win = Math.sin(Math.PI * ph);
        v += (s0 + (s1 - s0) * frac) * win * win;
        ph += drift;
        ph -= Math.floor(ph);
        this.phases[k] = ph;
      }
      out[i] = v;
      this.w = (this.w + 1) & this.mask;
    }
    return true;
  }
}
registerProcessor('golu-pitch', GoluPitch);
`;
export default VOICE_WORKLET_SRC;
