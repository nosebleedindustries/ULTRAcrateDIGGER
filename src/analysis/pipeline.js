// Pipeline de análisis completo (port del pipeline C++ verificado):
//   pcm 44.1k → 22050 → mel → Beat This! (chunks 1500/border 6 keep_first)
//   → postproceso → BPM/compás/fase
//   + VQT por chunks de 10 s → BTC (ventanas 108) → timeline de acordes
//   + Krumhansl (sobre la misma VQT) → tonalidad → primer acorde.
// `ort` se inyecta (window.ort en navegador, require('onnxruntime-web') en Node).
import { LogMelSpectrogram } from '../dsp/mel.js';
import { VqtFullRate } from '../dsp/vqt.js';
import { to22050 } from '../dsp/resample.js';
import { processBeats, estimateBpm, estimateBeatsPerBar } from './beatpost.js';
import { VOCAB, toDisplay } from './vocab.js';
import { BarGrid, resolveFirstChord } from './harmony.js';
import { estimateKey } from './harmony.js';

const CHUNK = 1500, BORDER = 6;      // Beat This!: 30 s a 50 fps, bordes 6
const BTC_WIN = 108;                 // timestep fijo de BTC
const BTC_CHUNK = 220500;            // 10 s @ 22050 = 108 frames
const TIME_UNIT = 10 / BTC_WIN;

export const VQT_TIME_UNIT = TIME_UNIT;   // segundos por frame de la VQT

const tick = () => new Promise(r => setTimeout(r, 0));

export async function analyze({ ort, pcm, sampleRate, beatSession, btcSession,
                                btcStats, onProgress }) {
  const prog = (stage, frac) => onProgress && onProgress(stage, frac);

  // 1. Resample a 22050
  prog('resample', 0);
  const y = to22050(pcm, sampleRate);
  await tick();

  // 2. Mel-espectrograma
  const mel = new LogMelSpectrogram();
  const spect = mel.compute(y, f => prog('mel', f));
  const totalFrames = spect.frames, nMel = mel.nMels, fps = mel.fps;
  await tick();

  // 3. Beat This!: chunking con bordes + agregación keep_first
  const starts = [];
  for (let s = -BORDER; s < totalFrames - BORDER; s += CHUNK - 2 * BORDER) starts.push(s);
  if (totalFrames > CHUNK - 2 * BORDER && starts.length)
    starts[starts.length - 1] = totalFrames - (CHUNK - BORDER);

  const beatLogits = new Float32Array(totalFrames).fill(-1000);
  const downLogits = new Float32Array(totalFrames).fill(-1000);
  const inName = beatSession.inputNames[0];
  for (let ci = 0; ci < starts.length; ++ci) {
    const start = starts[ci];
    const chunk = new Float32Array(CHUNK * nMel);
    const srcBegin = Math.max(start, 0), srcEnd = Math.min(start + CHUNK, totalFrames);
    const padLeft = Math.max(0, -start);
    for (let t = srcBegin; t < srcEnd; ++t)
      chunk.set(spect.data.subarray(t * nMel, (t + 1) * nMel),
                (padLeft + t - srcBegin) * nMel);
    const out = await beatSession.run({
      [inName]: new ort.Tensor('float32', chunk, [1, CHUNK, nMel]),
    });
    const beat = out[beatSession.outputNames[0]].data;
    const down = out[beatSession.outputNames[1]].data;
    const dstBegin = start + BORDER, dstEnd = start + CHUNK - BORDER;
    for (let t = dstBegin; t < dstEnd; ++t) {
      if (t < 0 || t >= totalFrames) continue;
      if (beatLogits[t] <= -999) {           // keep_first
        beatLogits[t] = beat[t - start];
        downLogits[t] = down[t - start];
      }
    }
    prog('beats', (ci + 1) / starts.length);
    await tick();
  }

  // 4. Postproceso → tiempos y TempoMap
  const { beatsSec, downbeatsSec } = processBeats(beatLogits, downLogits, fps);
  const bpm = estimateBpm(beatsSec);
  if (bpm <= 0) throw new Error('no se detectaron beats');
  const tempo = {
    bpm,
    beatsPerBar: estimateBeatsPerBar(beatsSec, downbeatsSec),
    firstDownbeatSec: downbeatsSec.length ? downbeatsSec[0] : beatsSec[0],
  };

  // 5. VQT por chunks de 10 s (como btc_src/features.py)
  prog('vqt', 0);
  const vqt = new VqtFullRate();
  const nBins = vqt.nBins;
  let feat = new Float64Array(0);
  let totalFeat = 0;
  const nChunks = Math.ceil(y.length / BTC_CHUNK);
  for (let c = 0; c < nChunks; ++c) {
    const part = vqt.computeLog(y.subarray(c * BTC_CHUNK,
                        Math.min(y.length, (c + 1) * BTC_CHUNK)),
                        f => prog('vqt', (c + f) / nChunks));
    const merged = new Float64Array(totalFeat * nBins + part.data.length);
    merged.set(feat); merged.set(part.data, totalFeat * nBins);
    feat = merged;
    totalFeat += part.frames;
    await tick();
  }

  // 6. BTC: z-norm con stats del checkpoint + ventanas de 108
  const { mean, std } = btcStats;
  const feat32 = new Float32Array(feat.length);
  for (let i = 0; i < feat.length; ++i) feat32[i] = (feat[i] - mean) / std;

  const labels = new Int32Array(totalFeat);
  const btcIn = btcSession.inputNames[0];
  for (let start = 0; start < totalFeat; start += BTC_WIN) {
    const valid = Math.min(BTC_WIN, totalFeat - start);
    const win = new Float32Array(BTC_WIN * nBins);
    win.set(feat32.subarray(start * nBins, (start + valid) * nBins));
    const out = await btcSession.run({
      [btcIn]: new ort.Tensor('float32', win, [1, BTC_WIN, nBins]),
    });
    const logits = out[btcSession.outputNames[0]].data;
    const nCls = logits.length / BTC_WIN;
    for (let t = 0; t < valid; ++t) {
      let bi = 0, bv = -Infinity;
      for (let k = 0; k < nCls; ++k) {
        const v = logits[t * nCls + k];
        if (v > bv) { bv = v; bi = k; }
      }
      labels[start + t] = bi;
    }
    prog('chords', Math.min(1, (start + BTC_WIN) / totalFeat));
    await tick();
  }

  // 7. Colapsar a eventos
  const chords = [];
  let runStart = 0;
  for (let t = 1; t <= totalFeat; ++t) {
    if (t === totalFeat || labels[t] !== labels[runStart]) {
      chords.push({
        startSec: runStart * TIME_UNIT,
        endSec: t * TIME_UNIT,
        label: toDisplay(VOCAB[labels[runStart]]),
      });
      runStart = t;
    }
  }

  // 8. Tonalidad (Krumhansl sobre la misma VQT) + primer acorde
  prog('key', 0);
  const key = estimateKey(feat, totalFeat, nBins, vqt.cfg.binsPerOctave);
  const grid = new BarGrid(tempo);
  const { chord: firstChord, lowConfidence } = resolveFirstChord(chords, grid, key);
  prog('done', 1);

  return { tempo, beatsSec, downbeatsSec, chords, key, firstChord,
           lowConfidence, grid, fps,
           // VQT cruda para re-análisis de tonalidad por selección
           vqtFeat: feat, vqtFrames: totalFeat, vqtBins: nBins,
           vqtBpo: vqt.cfg.binsPerOctave };
}
