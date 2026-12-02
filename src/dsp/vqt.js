// VqtFullRate — CQT EXACTA a tasa plena (port de src/dsp/VqtFullRate.cpp,
// verificado contra librosa.cqt: paridad log p50=0.020 y misma timeline
// de acordes del modelo BTC). Replica filters.wavelet + __vqt_filter_fft
// + escala 1/√lengths de librosa.vqt(scale=True).
import { FFT } from './fft.js';

export const VQT_CFG = {
  sampleRate: 22050, hop: 2048, fMin: 32.70319566257483, // C1
  nBins: 144, binsPerOctave: 24, filterScale: 1.0, gamma: 0.0,
  sparsityQuantile: 1e-3, logEps: 1e-6,
};

export class VqtFullRate {
  constructor(cfg = VQT_CFG) {
    this.cfg = cfg;
    const K = cfg.nBins;

    // frecuencias + bandwidth relativo (_relative_bandwidth de librosa)
    const freqs = new Float64Array(K), logf = new Float64Array(K);
    for (let k = 0; k < K; ++k) {
      freqs[k] = cfg.fMin * Math.pow(2, k / cfg.binsPerOctave);
      logf[k] = Math.log2(freqs[k]);
    }
    const alpha = new Float64Array(K);
    for (let k = 0; k < K; ++k) {
      const bpo = k === 0 ? 1 / (logf[1] - logf[0])
        : k === K - 1 ? 1 / (logf[K - 1] - logf[K - 2])
        : 2 / (logf[k + 1] - logf[k - 1]);
      const r = Math.pow(2, 2 / bpo);
      alpha[k] = (r - 1) / (r + 1);
    }

    // longitudes (wavelet_lengths, gamma=0)
    this.lengths = new Float64Array(K);
    let maxCount = 0;
    for (let k = 0; k < K; ++k) {
      const Q = cfg.filterScale / alpha[k];
      this.lengths[k] = Q * cfg.sampleRate / (freqs[k] + cfg.gamma / alpha[k]);
      const count = Math.ceil(Math.floor(this.lengths[k] / 2) - Math.floor(-this.lengths[k] / 2));
      if (count > maxCount) maxCount = count;
    }

    // n_fft = pow2 ≥ max longitud (pad_fft=True)
    let nFft = 1;
    while (nFft < maxCount) nFft <<= 1;
    this.nFft = nFft;
    this.fft = new FFT(nFft);
    const nSpec = nFft / 2 + 1;

    // construcción de la base + sparsify_rows(quantile)
    this.rows = [];
    const padRe = new Float64Array(nFft), padIm = new Float64Array(nFft);
    const spRe = new Float64Array(nFft), spIm = new Float64Array(nFft);
    for (let k = 0; k < K; ++k) {
      const ilen = this.lengths[k];
      const start = Math.floor(-ilen / 2), stop = Math.floor(ilen / 2);
      const count = Math.ceil(stop - start);

      // sig = phasor(n·2πf/sr) · hann periódica, norma L1
      let norm = 0;
      const sigRe = new Float64Array(count), sigIm = new Float64Array(count);
      for (let j = 0; j < count; ++j) {
        const phase = 2 * Math.PI * freqs[k] * (start + j) / cfg.sampleRate;
        const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * j / count);
        sigRe[j] = w * Math.cos(phase);
        sigIm[j] = w * Math.sin(phase);
        norm += w;
      }
      padRe.fill(0); padIm.fill(0);
      const lpad = (nFft - count) >> 1;
      for (let j = 0; j < count; ++j) {
        padRe[lpad + j] = sigRe[j] / norm;
        padIm[lpad + j] = sigIm[j] / norm;
      }

      // FFT, mitad positiva, escala lengths/n_fft
      this.fft.forward(padRe, padIm, spRe, spIm);
      const scl = this.lengths[k] / nFft;

      // sparsify_rows: umbral que retiene (1-q) de energía L1
      const mags = new Float64Array(nSpec);
      let rowSum = 0;
      for (let j = 0; j < nSpec; ++j) {
        mags[j] = Math.hypot(spRe[j], spIm[j]) * scl;
        rowSum += mags[j];
      }
      const sorted = Float64Array.from(mags).sort();
      let cum = 0, thresh = 0;
      for (let j = 0; j < nSpec; ++j) {
        cum += sorted[j];
        if (cum / rowSum >= cfg.sparsityQuantile) { thresh = sorted[j]; break; }
      }
      const idx = [], re = [], im = [];
      for (let j = 0; j < nSpec; ++j) {
        if (mags[j] >= thresh && mags[j] > 0) {
          idx.push(j); re.push(spRe[j] * scl); im.push(spIm[j] * scl);
        }
      }
      this.rows.push({ idx: Uint32Array.from(idx), re: Float64Array.from(re), im: Float64Array.from(im) });
    }
  }

  get nBins() { return this.cfg.nBins; }

  // frames = 1 + n/hop (center=True, ceros). Salida Float64Array
  // [frames×nBins] row-major con ln(mag + logEps).
  computeLog(samples, onProgress) {
    const { hop, nBins, logEps } = this.cfg;
    const n = samples.length;
    const frames = Math.floor(n / hop) + 1;
    const half = this.nFft / 2;
    const out = new Float64Array(frames * nBins);
    const fr = new Float64Array(this.nFft), fi = new Float64Array(this.nFft);
    const sr = new Float64Array(this.nFft), si = new Float64Array(this.nFft);
    const invSqrtLen = new Float64Array(nBins);
    for (let k = 0; k < nBins; ++k) invSqrtLen[k] = 1 / Math.sqrt(this.lengths[k]);

    for (let t = 0; t < frames; ++t) {
      const center = t * hop;
      fr.fill(0); fi.fill(0);
      const i0 = Math.max(0, half - center), i1 = Math.min(this.nFft, n - center + half);
      for (let i = i0; i < i1; ++i) fr[i] = samples[center - half + i];
      this.fft.forward(fr, fi, sr, si);
      const off = t * nBins;
      for (let k = 0; k < nBins; ++k) {
        const row = this.rows[k];
        let accRe = 0, accIm = 0;
        for (let j = 0; j < row.idx.length; ++j) {
          const c = row.idx[j];
          accRe += row.re[j] * sr[c] - row.im[j] * si[c];
          accIm += row.re[j] * si[c] + row.im[j] * sr[c];
        }
        out[off + k] = Math.log(Math.hypot(accRe, accIm) * invSqrtLen[k] + logEps);
      }
      if (onProgress && (t & 31) === 0) onProgress(t / frames);
    }
    return { data: out, frames };
  }
}
