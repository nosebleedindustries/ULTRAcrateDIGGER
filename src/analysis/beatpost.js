// BeatPostprocessor "minimal" de Beat This! (port de
// src/analysis/BeatPostprocessor.cpp, verificado con pesos reales):
// maxpool k7/s1/p3 (±70 ms), logit>0, dedup con media corrida sub-frame,
// frames→seg a 50 fps, downbeats snapped al beat más cercano + unique.
export function pickPeaks(logits) {
  const n = logits.length;
  const peaks = [];
  for (let i = 0; i < n; ++i) {
    if (logits[i] <= 0) continue;
    let isMax = true;
    const j0 = Math.max(0, i - 3), j1 = Math.min(n - 1, i + 3);
    for (let j = j0; j <= j1; ++j)
      if (logits[j] > logits[i]) { isMax = false; break; }
    if (isMax) peaks.push(i);
  }
  // dedup adyacentes con media incremental (conserva sub-frames)
  const dedup = [];
  for (let i = 0; i < peaks.length;) {
    let p = peaks[i], c = 1, j = i + 1;
    while (j < peaks.length && peaks[j] - peaks[j - 1] <= 1) {
      p += (peaks[j] - p) / ++c;
      ++j;
    }
    dedup.push(p);
    i = j;
  }
  return dedup;
}

export function processBeats(beatLogits, downLogits, fps) {
  const beatsSec = pickPeaks(beatLogits).map(f => f / fps);
  let downbeatsSec = pickPeaks(downLogits).map(f => f / fps);
  if (beatsSec.length) {
    downbeatsSec = downbeatsSec.map(d =>
      beatsSec.reduce((a, b) => Math.abs(a - d) < Math.abs(b - d) ? a : b));
  }
  downbeatsSec = [...new Set(downbeatsSec)].sort((a, b) => a - b);
  return { beatsSec, downbeatsSec };
}

export function estimateBpm(beatsSec) {
  if (beatsSec.length < 2) return 0;
  const ibis = [];
  for (let i = 1; i < beatsSec.length; ++i) ibis.push(beatsSec[i] - beatsSec[i - 1]);
  ibis.sort((a, b) => a - b);
  let bpm = 60 / ibis[ibis.length >> 1];      // mediana
  while (bpm < 55) bpm *= 2;                  // corrección de octava 55–215
  while (bpm > 215) bpm /= 2;
  return bpm;
}

export function estimateBeatsPerBar(beatsSec, downbeatsSec) {
  if (!beatsSec.length || downbeatsSec.length < 2) return 4;
  const idx = t => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < beatsSec.length; ++i) {
      const d = Math.abs(beatsSec[i] - t);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  };
  const hist = new Map();
  for (let i = 1; i < downbeatsSec.length; ++i) {
    const k = idx(downbeatsSec[i]) - idx(downbeatsSec[i - 1]);
    hist.set(k, (hist.get(k) || 0) + 1);
  }
  let best = 4, bestCount = 0;
  for (const [k, v] of hist)
    if (k >= 2 && k <= 12 && v > bestCount) { best = k; bestCount = v; }
  return best;
}
