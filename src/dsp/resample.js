// HalfBandResampler — diezmado 2:1 con FIR half-band (port de
// src/dsp/Resampler.cpp). 44100 → 22050 para los dos modelos.
export class HalfBandResampler {
  constructor(firTaps = 127) {
    if (firTaps % 2 === 0) ++firTaps;
    this.taps = new Float64Array(firTaps);
    const mid = firTaps >> 1, fc = 0.25;
    let sum = 0;
    for (let i = 0; i < firTaps; ++i) {
      const k = i - mid;
      const h = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
      const w = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (firTaps - 1));
      this.taps[i] = h * w;
      sum += this.taps[i];
    }
    for (let i = 0; i < firTaps; ++i) this.taps[i] /= sum;
  }

  decimate2x(input) {
    const n = input.length, outN = n >> 1;
    const out = new Float64Array(outN);
    const taps = this.taps, mid = taps.length >> 1;
    for (let i = 0; i < outN; ++i) {
      const center = 2 * i;
      let acc = 0;
      const t0 = Math.max(0, mid - center);
      const t1 = Math.min(taps.length, n - center + mid);
      for (let t = t0; t < t1; ++t) acc += taps[t] * input[center + t - mid];
      out[i] = acc;
    }
    return out;
  }
}

// Acepta 44100 o 22050; devuelve Float64Array a 22050.
export function to22050(samples, sampleRate) {
  if (sampleRate === 22050) return samples instanceof Float64Array
    ? samples : Float64Array.from(samples);
  if (sampleRate === 44100) return new HalfBandResampler().decimate2x(samples);
  throw new Error('sample rate no soportado: ' + sampleRate);
}
