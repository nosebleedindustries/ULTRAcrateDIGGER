// LogMelSpectrogram — front-end EXACTO de Beat This! (port de
// src/dsp/MelSpectrogram.cpp, verificado contra torchaudio p99=0.0498):
//   sr=22050, n_fft=1024, hop=441 (50 fps), 128 mels, fmin=30, fmax=11000,
//   mel_scale="slaney" SIN norma de filtro, magnitudes/√n_fft, log1p(1000·x),
//   center=True (ceros) → frames = n/hop + 1
import { FFT } from './fft.js';

export const MEL_CFG = {
  sampleRate: 22050, nFft: 1024, hop: 441, nMels: 128, fMin: 30, fMax: 11000,
};

function hzToMel(hz) {
  const fSp = 200 / 3;
  if (hz < 1000) return hz / fSp;
  return 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27);
}
function melToHz(mel) {
  const fSp = 200 / 3, minLogMel = 15;
  if (mel < minLogMel) return mel * fSp;
  return 1000 * Math.exp((Math.log(6.4) / 27) * (mel - minLogMel));
}

export class LogMelSpectrogram {
  constructor(cfg = MEL_CFG) {
    this.cfg = cfg;
    this.fft = new FFT(cfg.nFft);
    this.window = new Float64Array(cfg.nFft);
    for (let i = 0; i < cfg.nFft; ++i)
      this.window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / cfg.nFft);
    // banco triangular slaney SIN normalizar
    const nBins = cfg.nFft / 2 + 1;
    this.filterbank = [];
    const melLo = hzToMel(cfg.fMin), melHi = hzToMel(cfg.fMax);
    for (let m = 0; m < cfg.nMels; ++m) {
      const m0 = melLo + (melHi - melLo) * m / (cfg.nMels + 1);
      const m1 = melLo + (melHi - melLo) * (m + 1) / (cfg.nMels + 1);
      const m2 = melLo + (melHi - melLo) * (m + 2) / (cfg.nMels + 1);
      const f0 = melToHz(m0), f1 = melToHz(m1), f2 = melToHz(m2);
      const row = new Float64Array(nBins);
      for (let k = 0; k < nBins; ++k) {
        const f = k * cfg.sampleRate / cfg.nFft;
        if (f >= f0 && f <= f1) row[k] = (f - f0) / (f1 - f0);
        else if (f > f1 && f <= f2) row[k] = (f2 - f) / (f2 - f1);
      }
      this.filterbank.push(row);
    }
  }

  get nMels() { return this.cfg.nMels; }
  get fps() { return this.cfg.sampleRate / this.cfg.hop; }

  // Devuelve {data: Float64Array [frames×nMels] row-major, frames}
  compute(samples, onProgress) {
    const { nFft, hop, nMels } = this.cfg;
    const n = samples.length;
    const pad = nFft / 2;
    const frames = Math.floor(n / hop) + 1;
    const nSpec = nFft / 2 + 1;
    const invNorm = 1 / Math.sqrt(nFft);
    const out = new Float64Array(frames * nMels);
    const fr = new Float64Array(nFft), fi = new Float64Array(nFft);
    const sr = new Float64Array(nFft), si = new Float64Array(nFft);
    for (let t = 0; t < frames; ++t) {
      const center = t * hop;
      fr.fill(0); fi.fill(0);
      const i0 = Math.max(0, pad - center), i1 = Math.min(nFft, n - center + pad);
      for (let i = i0; i < i1; ++i) fr[i] = samples[center - pad + i] * this.window[i];
      this.fft.forward(fr, fi, sr, si);
      const off = t * nMels;
      for (let m = 0; m < nMels; ++m) {
        const filt = this.filterbank[m];
        let e = 0;
        for (let k = 0; k < nSpec; ++k) {
          const w = filt[k];
          if (w !== 0) e += w * Math.hypot(sr[k], si[k]);
        }
        out[off + m] = Math.log1p(1000 * e * invNorm);
      }
      if (onProgress && (t & 1023) === 0) onProgress(t / frames);
    }
    return { data: out, frames };
  }
}
