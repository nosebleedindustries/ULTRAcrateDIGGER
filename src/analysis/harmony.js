// BarGrid + FirstChordResolver + KeyEstimator (Krumhansl-Schmuckler)
// Ports de src/core/BarGrid.cpp, src/analysis/FirstChordResolver.cpp y
// src/analysis/KeyEstimatorKrumhansl.cpp.

export class BarGrid {
  constructor({ bpm, beatsPerBar, firstDownbeatSec }) {
    this.bpm = bpm;
    this.beatsPerBar = beatsPerBar;
    this.firstDownbeatSec = firstDownbeatSec;
  }
  barDurationSec() { return this.beatsPerBar * 60 / this.bpm; }
  barStartSec(k) { return this.firstDownbeatSec + k * this.barDurationSec(); }
  barAt(tSec) { return Math.floor((tSec - this.firstDownbeatSec) / this.barDurationSec()); }
  snapToBarStart(tSec) {
    return this.barStartSec(Math.round((tSec - this.firstDownbeatSec) / this.barDurationSec()));
  }
  rangeFrom(anchorSec, numBars) {
    numBars = Math.max(1, numBars);
    const firstBar = this.barAt(anchorSec);
    return { firstBar, numBars,
             startSec: this.barStartSec(firstBar),
             endSec: this.barStartSec(firstBar + numBars) };
  }
}

export function rootOf(label) {
  if (!label || label === 'N') return '';
  let root = label[0];
  if (label.length > 1 && (label[1] === '#' || label[1] === 'b')) root += label[1];
  return root;
}

export function chordAtBar(chords, grid, barIndex) {
  const a = grid.barStartSec(barIndex), b = grid.barStartSec(barIndex + 1);
  const coverage = new Map();
  for (const c of chords) {
    const overlap = Math.min(b, c.endSec) - Math.max(a, c.startSec);
    if (overlap > 0 && c.label !== 'N')
      coverage.set(c.label, (coverage.get(c.label) || 0) + overlap);
  }
  if (!coverage.size) return 'N';
  let best = 'N', bestV = -1;
  for (const [k, v] of coverage) if (v > bestV) { best = k; bestV = v; }
  return best;
}

export function resolveFirstChord(chords, grid, key) {
  const chord = chordAtBar(chords, grid, 0);
  if (chord === 'N') return { chord, lowConfidence: true };
  const tonic = rootOf(key.key);
  const lowConfidence = !!tonic && rootOf(chord) !== tonic;
  return { chord, lowConfidence };
}

// ── Krumhansl-Schmuckler ────────────────────────────────────────────────
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const K_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const K_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// logCqt: Float64Array [frames×nBins] ln-magnitudes, fMin=C1.
// Replica el pipeline del KeyEstimator C++: z-norm de clip → exp →
// pliegue a 12 pitch classes (round(12·b/bpo) mod 12) → media → correlación.
export function estimateKey(logCqt, frames, nBins, binsPerOctave) {
  // z-normalización por clip (como CqtConfig.zNormClip)
  let mean = 0;
  const N = frames * nBins;
  for (let i = 0; i < N; ++i) mean += logCqt[i];
  mean /= N;
  let varr = 0;
  for (let i = 0; i < N; ++i) { const d = logCqt[i] - mean; varr += d * d; }
  const invStd = 1 / (Math.sqrt(varr / N) + 1e-8);

  const meanChroma = new Float64Array(12);
  for (let t = 0; t < frames; ++t) {
    const off = t * nBins;
    for (let b = 0; b < nBins; ++b) {
      const pc = Math.round(12 * b / binsPerOctave) % 12;
      meanChroma[pc] += Math.exp((logCqt[off + b] - mean) * invStd);
    }
  }
  for (let p = 0; p < 12; ++p) meanChroma[p] /= Math.max(1, frames);

  const corr = (a, b) => {
    let ma = 0, mb = 0;
    for (let i = 0; i < 12; ++i) { ma += a[i]; mb += b[i]; }
    ma /= 12; mb /= 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; ++i) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
  };

  let best = 0, bestScore = -2;
  for (let k = 0; k < 24; ++k) {
    const prof = k < 12 ? K_MAJOR : K_MINOR;
    const root = k % 12;
    const rotated = new Float64Array(12);
    for (let i = 0; i < 12; ++i) rotated[i] = meanChroma[(i + root) % 12];
    const c = corr(rotated, prof);
    if (c > bestScore) { bestScore = c; best = k; }
  }
  return {
    key: NOTE_NAMES[best % 12] + (best < 12 ? ' major' : ' minor'),
    confidence: (bestScore + 1) / 2,
  };
}
