// AUTO_CRATE DIGGER — análisis y corte local por compases.
// Flujo: archivo → decode (OfflineAudioContext 44.1k mono) → análisis
// (Beat This! + BTC + Krumhansl, todo local con ONNX Runtime Web) →
// waveform sin rejilla → ancla/slider → loop → export WAV.
import { analyze, VQT_TIME_UNIT } from './analysis/pipeline.js';
import { estimateKey } from './analysis/harmony.js';
import { encodeWav16, slice } from './wav.js';

const $ = id => document.getElementById(id);
const els = {
  dropzone: $('dropzone'), fileInput: $('file-input'), dzFile: $('dz-file'),
  progress: $('progress'), progStage: $('prog-stage'), progPct: $('prog-pct'),
  progFill: $('prog-fill'), progNote: $('prog-note'),
  editor: $('editor'), wave: $('wave'), waveWrap: $('wave-wrap'),
  chordStrip: $('chord-strip'), playhead: $('playhead'),
  transport: $('transport'), btnLoop: $('btn-loop'), btnExport: $('btn-export'),
  btnNew: $('btn-new'), barsSlider: $('bars-slider'), barsReadout: $('bars-readout'),
  anchorReadout: $('anchor-readout'), durReadout: $('dur-readout'),
  keyReadout: $('key-readout'),
  metrics: $('metrics'), mBpm: $('m-bpm'), mMeter: $('m-meter'),
  mPhase: $('m-phase'), mKey: $('m-key'), mFirst: $('m-first'),
  errorBox: $('error-box'),
  sourceName: $('source-name'), sourceStatus: $('source-status'), sourceLed: $('source-led'),
  editorFile: $('editor-file'),
  stepSource: $('step-source'), stepAnalyze: $('step-analyze'), stepSlice: $('step-slice'),
  btnZoomOut: $('btn-zoom-out'), btnZoomIn: $('btn-zoom-in'), btnZoomFit: $('btn-zoom-fit'),
  zoomReadout: $('zoom-readout'), panControl: $('pan-control'), panSlider: $('pan-slider'),
  btnRandom: $('btn-random'),
};

function setWorkflow(active) {
  const order = ['source', 'analyze', 'slice'];
  const stepEls = { source: els.stepSource, analyze: els.stepAnalyze, slice: els.stepSlice };
  const activeIndex = order.indexOf(active);
  for (const [index, name] of order.entries()) {
    const el = stepEls[name];
    const done = index < activeIndex;
    el.classList.toggle('active', index === activeIndex);
    el.classList.toggle('done', done);
    el.querySelector('.step-state').textContent = done ? 'DONE' : index === activeIndex ? 'OPEN' : 'WAIT';
  }
}

const STAGE_LABELS = {
  resample: 'remuestreando a 22050 Hz',
  mel: 'mel-espectrograma (Beat This!)',
  beats: 'detectando beats y downbeats',
  vqt: 'CQT exacta (144 bins)',
  chords: 'reconociendo acordes (BTC)',
  key: 'estimando tonalidad',
  done: 'listo',
  models: 'cargando modelos ONNX',
  decode: 'decodificando audio',
  transfer: 'transfiriendo audio al cutter',
};

const state = {
  fileName: '',
  pcm: null,            // Float32Array mono 44100
  sampleRate: 44100,
  duration: 0,
  result: null,         // salida de analyze()
  anchorBar: 0,
  numBars: 8,
  sessions: null,       // {beatSession, btcSession} cacheados entre archivos
  playing: false,
  audioCtx: null,
  source: null,
  audioBuffer: null,    // AudioBuffer original para playback
  zoom: 1,
  viewStart: 0,
};

// ── Errores ─────────────────────────────────────────────────
let errorTimer = null;
function showError(msg) {
  els.errorBox.textContent = msg;
  els.errorBox.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { els.errorBox.hidden = true; }, 8000);
}

// ── Progreso ────────────────────────────────────────────────
function setProgress(stage, frac) {
  els.progStage.textContent = STAGE_LABELS[stage] ?? stage;
  const pct = Math.round(Math.min(1, Math.max(0, frac)) * 100);
  els.progPct.textContent = pct + '%';
  els.progFill.style.width = pct + '%';
}

// ── Carga de modelos (con progreso de descarga) ─────────────
async function fetchWithProgress(url, onFrac) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`no se pudo cargar ${url}: HTTP ${res.status}`);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onFrac(got / total);
  }
  const buf = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf.buffer;
}

async function loadSessions() {
  if (state.sessions) return state.sessions;
  ort.env.wasm.numThreads = 1;   // sin COOP/COEP no hay SharedArrayBuffer
  ort.env.wasm.wasmPaths = new URL('vendor/ort/', window.location.href).href;
  setProgress('models', 0);
  els.progNote.textContent = 'descargando Beat This! (83 MB) — solo la primera vez';
  const beatBuf = await fetchWithProgress('models/beat_this.onnx',
    f => setProgress('models', f * 0.85));
  els.progNote.textContent = 'compilando Beat This! en WASM…';
  const beatSession = await ort.InferenceSession.create(beatBuf,
    { executionProviders: ['wasm'] });
  setProgress('models', 0.9);
  els.progNote.textContent = 'cargando BTC (acordes)…';
  const btcBuf = await fetchWithProgress('models/btc.onnx', () => {});
  const btcSession = await ort.InferenceSession.create(btcBuf,
    { executionProviders: ['wasm'] });
  const statsTxt = await (await fetch('models/btc_stats.txt')).text();
  const [mean, std] = statsTxt.trim().split(/\s+/).map(Number);
  setProgress('models', 1);
  els.progNote.textContent = '';
  state.sessions = { beatSession, btcSession, btcStats: { mean, std } };
  return state.sessions;
}

// ── Entrada de archivo ──────────────────────────────────────
function wireDropzone() {
  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
  });
  els.fileInput.addEventListener('change', () => {
    if (els.fileInput.files[0]) handleFile(els.fileInput.files[0]);
    els.fileInput.value = '';
  });
  for (const ev of ['dragenter', 'dragover']) {
    window.addEventListener(ev, e => {
      e.preventDefault();
      els.dropzone.classList.add('dragover');
    });
  }
  for (const ev of ['dragleave', 'drop']) {
    window.addEventListener(ev, e => {
      e.preventDefault();
      if (ev === 'dragleave' && e.relatedTarget) return;
      els.dropzone.classList.remove('dragover');
    });
  }
  window.addEventListener('drop', e => {
    const f = e.dataTransfer?.files?.[0];
    if (f) handleFile(f);
  });
}

function prepareAudio(name) {
  stopLoop();
  state.fileName = name;
  state.result = null;
  state.pcm = null;
  state.audioBuffer = null;
  els.sourceName.textContent = name;
  els.sourceStatus.textContent = 'ANALYSIS RUNNING';
  els.sourceLed.classList.add('ready');
  els.btnRandom.disabled = true;
  setWorkflow('analyze');
  els.dzFile.textContent = name;
  els.dzFile.hidden = false;
  els.dropzone.hidden = false;
  els.editor.hidden = true;
  els.transport.hidden = true;
  els.metrics.hidden = true;
  els.progress.hidden = false;
}

async function processAudio(raw) {
  setProgress('decode', 0.4);
  // decode a mono 44.1k vía OfflineAudioContext (acepta mp3/wav/m4a/webm…)
  const octx = new OfflineAudioContext(1, 1, 44100);
  const audioBuffer = await octx.decodeAudioData(raw);
  state.audioBuffer = audioBuffer;
  state.pcm = audioBuffer.getChannelData(0);
  state.sampleRate = audioBuffer.sampleRate;
  state.duration = audioBuffer.duration;
  setProgress('decode', 1);

  const { beatSession, btcSession, btcStats } = await loadSessions();
  state.result = await analyze({
    ort, pcm: state.pcm, sampleRate: state.sampleRate,
    beatSession, btcSession, btcStats,
    onProgress: setProgress,
  });
  enterEditor();
}

function audioError(err) {
  console.error(err);
  els.progress.hidden = true;
  els.sourceStatus.textContent = 'INPUT ERROR';
  showError(err.message || String(err));
}

async function handleFile(file) {
  prepareAudio(file.name);
  try {
    setProgress('decode', 0.1);
    const raw = await file.arrayBuffer();
    await processAudio(raw);
  } catch (err) { audioError(err); }
}

async function importRemoteAudio(videoId, title) {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    showError('El vídeo enlazado no tiene un identificador válido.');
    return;
  }
  prepareAudio(`${title}.audio`);
  els.progNote.textContent = 'transferencia automática desde YouTube — sin descarga manual';
  try {
    setProgress('transfer', 0.12);
    const response = await fetch(`/api/audio/${encodeURIComponent(videoId)}`);
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      const error = new Error(data?.error || `No se pudo transferir el audio (HTTP ${response.status}).`);
      error.code = data?.code || 'TRANSFER_ERROR';
      throw error;
    }
    setProgress('transfer', 0.45);
    const raw = await response.arrayBuffer();
    if (!raw.byteLength) throw new Error('La fuente no devolvió audio. Prueba otro vídeo.');
    setProgress('transfer', 0.85);
    await processAudio(raw);
  } catch (err) {
    if (err.code === 'YOUTUBE_NETWORK_BLOCKED')
      err.message = 'Este servidor no puede conectar con YouTube. No es un fallo del disco: AUTO CUT necesita la versión local/de escritorio. Puedes usar LISTEN o arrastrar tu archivo.';
    audioError(err);
  }
}

window.addEventListener('crate:auto-import', event => {
  const { videoId, title } = event.detail || {};
  if (videoId) importRemoteAudio(videoId, title || 'AUTO_CRATE sample');
});

// ── Editor ──────────────────────────────────────────────────
function enterEditor() {
  const r = state.result;
  els.progress.hidden = true;
  els.dropzone.hidden = true;
  els.editor.hidden = false;
  els.transport.hidden = false;
  els.metrics.hidden = false;
  els.sourceStatus.textContent = 'ANALYSIS COMPLETE';
  els.editorFile.textContent = state.fileName;
  setWorkflow('slice');

  els.mBpm.textContent = r.tempo.bpm.toFixed(1);
  els.mMeter.textContent = r.tempo.beatsPerBar + '/4';
  els.mPhase.textContent = r.tempo.firstDownbeatSec.toFixed(3) + ' s';
  els.mKey.textContent = r.key.key;
  els.mFirst.textContent = r.firstChord + (r.lowConfidence ? ' ?' : '');

  state.anchorBar = 0;
  state.zoom = 1;
  state.viewStart = 0;
  peaksCache = null;
  els.barsSlider.value = state.numBars;
  els.btnLoop.disabled = false;
  els.btnExport.disabled = false;
  els.btnRandom.disabled = false;

  buildChordStrip();
  drawWave();
  updateReadouts();
  updateZoomUI();
}

function totalBars() {
  const r = state.result;
  return Math.max(0, Math.floor(
    (state.duration - r.tempo.firstDownbeatSec) / r.grid.barDurationSec()));
}

// ── Snap musical: duraciones 1, 2, 4, 8, 16, 32, 64 ────────
const MUSICAL_BARS = [1, 2, 4, 8, 16, 32, 64];
function snapBars(n) {
  let best = MUSICAL_BARS[0];
  for (const m of MUSICAL_BARS) {
    if (Math.abs(m - n) <= Math.abs(best - n)) best = m;
  }
  return best;
}

function selRange() {
  const r = state.result;
  const bars = Math.min(state.numBars, Math.max(1, totalBars() - state.anchorBar));
  return r.grid.rangeFrom(r.grid.barStartSec(state.anchorBar) + 1e-6, bars);
}

function updateReadouts() {
  const range = selRange();
  els.anchorReadout.textContent =
    `BAR ${range.firstBar} · ${range.startSec.toFixed(3)} S`;
  els.durReadout.textContent = (range.endSec - range.startSec).toFixed(3) + ' S';
  els.barsReadout.textContent = String(state.numBars).padStart(2, '0');
  const sk = segmentKey();
  els.keyReadout.textContent = sk
    ? sk.key + (sk.confidence < 0.65 ? ' ?' : '')
    : state.result.key.key + ' (global)';
  markChordSelection(range);
}

// ── Tonalidad del tramo seleccionado (Krumhansl sobre la VQT) ─
function segmentKey() {
  const r = state.result;
  if (!r || !r.vqtFeat) return null;
  const range = selRange();
  const f0 = Math.max(0, Math.floor(range.startSec / VQT_TIME_UNIT));
  const f1 = Math.min(r.vqtFrames, Math.ceil(range.endSec / VQT_TIME_UNIT));
  if (f1 - f0 < 10) return null;          // tramo demasiado corto → key global
  return estimateKey(
    r.vqtFeat.subarray(f0 * r.vqtBins, f1 * r.vqtBins),
    f1 - f0, r.vqtBins, r.vqtBpo);
}

// ── Waveform, zoom y ventana visible ───────────────────────
const ZOOM_LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];
let peaksCache = null;

function viewWindow() {
  const visible = state.duration / state.zoom;
  const maxStart = Math.max(0, state.duration - visible);
  const start = Math.max(0, Math.min(state.viewStart, maxStart));
  return { start, end: start + visible, duration: visible, maxStart };
}

function updateZoomUI() {
  els.zoomReadout.textContent = state.zoom.toFixed(1) + '×';
  els.btnZoomOut.disabled = state.zoom <= 1;
  els.btnZoomFit.disabled = state.zoom <= 1;
  els.btnZoomIn.disabled = state.zoom >= ZOOM_LEVELS.at(-1);
  els.panControl.hidden = state.zoom <= 1;
  const view = viewWindow();
  els.panSlider.value = view.maxStart ? Math.round(state.viewStart / view.maxStart * 1000) : 0;
}

function renderView() {
  peaksCache = null;
  buildChordStrip();
  drawWave();
  updateReadouts();
  updateZoomUI();
}

function setZoom(nextZoom, focusSec = null) {
  const oldView = viewWindow();
  const focus = focusSec ?? oldView.start + oldView.duration / 2;
  const ratio = (focus - oldView.start) / oldView.duration;
  state.zoom = Math.max(1, Math.min(ZOOM_LEVELS.at(-1), nextZoom));
  const visible = state.duration / state.zoom;
  state.viewStart = Math.max(0, Math.min(
    focus - ratio * visible, state.duration - visible));
  renderView();
}

function zoomStep(direction) {
  let index = ZOOM_LEVELS.reduce((best, z, i) =>
    Math.abs(z - state.zoom) < Math.abs(ZOOM_LEVELS[best] - state.zoom) ? i : best, 0);
  index = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, index + direction));
  setZoom(ZOOM_LEVELS[index]);
}

function computePeaks(nCols, startSec, endSec) {
  const pcm = state.pcm;
  const first = Math.max(0, Math.floor(startSec * state.sampleRate));
  const last = Math.min(pcm.length, Math.ceil(endSec * state.sampleRate));
  const span = Math.max(1, last - first);
  const mins = new Float32Array(nCols), maxs = new Float32Array(nCols);
  for (let c = 0; c < nCols; ++c) {
    const a = first + Math.floor(c * span / nCols);
    const b = Math.min(last, first + Math.floor((c + 1) * span / nCols));
    const stride = Math.max(1, Math.floor((b - a) / 1024));
    let mn = Infinity, mx = -Infinity;
    for (let i = a; i < b; i += stride) {
      const v = pcm[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (mn === Infinity) { mn = 0; mx = 0; }
    mins[c] = mn; maxs[c] = mx;
  }
  return { mins, maxs };
}

function drawWave() {
  const cv = els.wave;
  const wrap = els.waveWrap;
  const dpr = window.devicePixelRatio || 1;
  const W = wrap.clientWidth, H = wrap.clientHeight;
  if (!W || !H) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);

  const view = viewWindow();
  const x = t => (t - view.start) / view.duration * W;
  const cacheKey = `${W}:${view.start.toFixed(4)}:${view.end.toFixed(4)}`;
  if (!peaksCache || peaksCache.key !== cacheKey) {
    peaksCache = { ...computePeaks(W, view.start, view.end), key: cacheKey };
  }
  const { mins, maxs } = peaksCache;
  const range = selRange();
  const mid = H / 2;

  ctx.clearRect(0, 0, W, H);

  // Selección naranja translúcida, recortada a la ventana visible.
  const sx0 = Math.max(0, x(range.startSec));
  const sx1 = Math.min(W, x(range.endSec));
  if (sx1 > sx0) {
    ctx.fillStyle = 'rgba(255,116,28,0.09)';
    ctx.fillRect(sx0, 0, sx1 - sx0, H);
  }

  // Onda de líneas horizontales apiladas, como los displays Brick Pro.
  const amplitudes = new Float32Array(W);
  for (let c = 0; c < W; ++c)
    amplitudes[c] = Math.max(Math.abs(mins[c]), Math.abs(maxs[c]));
  const waveHalf = H * 0.38;
  ctx.strokeStyle = 'rgba(151,183,193,0.88)';
  ctx.lineWidth = 1;
  for (let y = mid - waveHalf; y <= mid + waveHalf; y += 3) {
    const threshold = Math.abs(y - mid) / waveHalf;
    let drawing = false;
    ctx.beginPath();
    for (let c = 0; c < W; ++c) {
      if (amplitudes[c] >= threshold) {
        if (!drawing) { ctx.moveTo(c, Math.round(y) + 0.5); drawing = true; }
        ctx.lineTo(c + 1, Math.round(y) + 0.5);
      } else {
        drawing = false;
      }
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(145,183,196,0.20)';
  ctx.beginPath(); ctx.moveTo(0, mid + 0.5); ctx.lineTo(W, mid + 0.5); ctx.stroke();

  // Sin rejilla visual: el snapping sigue siendo a compases completos.
  // Borde y tiradores de la selección.
  if (sx1 > sx0) {
    ctx.strokeStyle = 'rgba(255,116,28,0.92)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx0 + 0.75, 0.75, Math.max(0, sx1 - sx0 - 1.5), H - 1.5);
    const hh = Math.min(32, H * 0.5);
    ctx.fillStyle = '#FF741C';
    if (x(range.startSec) >= 0 && x(range.startSec) <= W)
      ctx.fillRect(x(range.startSec) - 2, mid - hh / 2, 4, hh);
    if (x(range.endSec) >= 0 && x(range.endSec) <= W)
      ctx.fillRect(x(range.endSec) - 2, mid - hh / 2, 4, hh);
  }
}

function buildChordStrip() {
  const r = state.result;
  const view = viewWindow();
  els.chordStrip.innerHTML = '';
  for (const c of r.chords) {
    if (c.endSec < view.start || c.startSec > view.end) continue;
    const a = Math.max(c.startSec, view.start);
    const b = Math.min(c.endSec, view.end);
    const seg = document.createElement('div');
    seg.className = 'chord-seg';
    seg.style.width = Math.max(0, (b - a) / view.duration * 100) + '%';
    seg.textContent = c.label;
    seg.dataset.start = c.startSec;
    seg.dataset.end = c.endSec;
    if (c.label === 'N') seg.style.opacity = '0.4';
    els.chordStrip.appendChild(seg);
  }
}

function markChordSelection(range) {
  for (const seg of els.chordStrip.children) {
    const a = +seg.dataset.start, b = +seg.dataset.end;
    const overlap = Math.min(range.endSec, b) - Math.max(range.startSec, a);
    seg.classList.toggle('in-sel', overlap > 0.01);
  }
}

// ── Loop preview ────────────────────────────────────────────
function audioCtx() {
  if (!state.audioCtx)
    state.audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });
  return state.audioCtx;
}

function startLoop() {
  const ctx = audioCtx();
  const range = selRange();
  const src = ctx.createBufferSource();
  src.buffer = state.audioBuffer;
  src.loop = true;
  src.loopStart = Math.max(0, range.startSec);
  src.loopEnd = Math.min(state.duration, range.endSec);
  src.connect(ctx.destination);
  src.start(0, range.startSec);
  state.source = src;
  state.playing = true;
  els.btnLoop.classList.add('playing');
  els.btnLoop.querySelector('span').textContent = 'STOP LOOP';
  els.playhead.hidden = false;
  tickPlayhead();
}

function stopLoop() {
  if (state.source) {
    try { state.source.stop(); } catch {}
    state.source.disconnect();
    state.source = null;
  }
  state.playing = false;
  els.btnLoop.classList.remove('playing');
  els.btnLoop.querySelector('span').textContent = 'PLAY LOOP';
  els.playhead.hidden = true;
}

function tickPlayhead() {
  if (!state.playing) return;
  const ctx = audioCtx();
  const range = selRange();
  const loopDur = range.endSec - range.startSec;
  const t = ctx.currentTime;
  if (!state.loopT0) state.loopT0 = t;
  const pos = range.startSec + ((t - state.loopT0) % loopDur);
  const wrap = els.waveWrap;
  const view = viewWindow();
  els.playhead.style.left = ((pos - view.start) / view.duration * wrap.clientWidth) + 'px';
  requestAnimationFrame(tickPlayhead);
}

// ── Export ──────────────────────────────────────────────────
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// relativo mayor/menor: misma escala, alternativa que encaja con la canción
function relativeKey(keyLabel) {
  const m = /^([A-G]#?)\s*(major|minor)$/.exec(keyLabel || '');
  if (!m) return null;
  const idx = NOTE_NAMES.indexOf(m[1]);
  if (idx < 0) return null;
  return m[2] === 'major'
    ? NOTE_NAMES[(idx + 9) % 12] + 'minor'
    : NOTE_NAMES[(idx + 3) % 12] + 'major';
}

function exportCut() {
  const range = selRange();
  const cut = slice(state.pcm, state.sampleRate, range.startSec, range.endSec);
  const wav = encodeWav16(cut, state.sampleRate);
  const blob = new Blob([wav], { type: 'audio/wav' });
  const a = document.createElement('a');
  const base = state.fileName.replace(/\.[^.]+$/, '') || 'audio';
  const r = state.result;
  const bpmTag = String(Math.round(r.tempo.bpm));
  // tonalidad re-analizada sobre el tramo seleccionado (más precisa)
  const sk = segmentKey();
  const keyLabel = sk ? sk.key : r.key.key;
  const keyTag = keyLabel.replace(/\s+/g, '');
  const rel = relativeKey(keyLabel);
  const relTag = rel ? '_rel' + rel.replace(/\s+/g, '') : '';
  a.href = URL.createObjectURL(blob);
  a.download =
    `${base}_compases${range.firstBar}-${range.firstBar + range.numBars - 1}` +
    `_${bpmTag}bpm_${keyTag}${relTag}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// aplica cambios de selección: refresca UI y reinicia el loop si suena
function refreshSel() {
  els.barsSlider.value = state.numBars;
  if (state.playing) { stopLoop(); state.loopT0 = null; audioCtx().resume(); startLoop(); }
  drawWave();
  updateReadouts();
}

// ── Arrastre de la selección sobre la onda ────────────────
const HANDLE_PX = 10;      // tolerancia de los tiradores laterales
let selDrag = null;        // {mode:'move'|'left'|'right', grabOff, endBar}

function selEdgesPx() {
  const range = selRange();
  const W = els.waveWrap.clientWidth;
  const view = viewWindow();
  return [(range.startSec - view.start) / view.duration * W,
          (range.endSec - view.start) / view.duration * W];
}

// coordenada X dentro del canvas (rect incluye el borde de 1 px; el canvas no)
function canvasX(clientX) {
  const rect = els.waveWrap.getBoundingClientRect();
  return clientX - rect.left - 1;
}

function hitZone(clientX) {
  const px = canvasX(clientX);
  const [x0, x1] = selEdgesPx();
  if (Math.abs(px - x0) <= HANDLE_PX) return 'left';
  if (Math.abs(px - x1) <= HANDLE_PX) return 'right';
  if (px > x0 && px < x1) return 'move';
  return null;
}

function barAtClientX(clientX) {
  const W = els.waveWrap.clientWidth;
  const view = viewWindow();
  const t = view.start + Math.max(0, Math.min(1, canvasX(clientX) / W)) * view.duration;
  return state.result.grid.barAt(t);
}

function dragTo(clientX) {
  const bar = barAtClientX(clientX);
  const tb = totalBars();
  if (selDrag.mode === 'move') {
    state.anchorBar = Math.max(0, Math.min(
      Math.round(bar - selDrag.grabOff), tb - state.numBars));
  } else if (selDrag.mode === 'right') {
    const a = state.anchorBar;
    const raw = Math.max(1, Math.min(bar - a + 1, tb - a));
    state.numBars = Math.max(1, Math.min(snapBars(raw), tb - a));
  } else if (selDrag.mode === 'left') {
    const end = selDrag.endBar;               // borde derecho fijo
    const a = Math.max(0, Math.min(bar, end - 1));
    const bars = Math.max(1, Math.min(snapBars(end - a), end));
    state.numBars = bars;
    state.anchorBar = end - bars;
  }
  refreshSel();
}

function wireWaveDrag() {
  const wrap = els.waveWrap;
  wrap.addEventListener('pointerdown', e => {
    if (!state.result) return;
    const zone = hitZone(e.clientX);
    const tb = totalBars();
    if (zone === 'move') {
      selDrag = { mode: 'move',
        grabOff: barAtClientX(e.clientX) - state.anchorBar };
    } else if (zone === 'left' || zone === 'right') {
      selDrag = { mode: zone, endBar: state.anchorBar + state.numBars };
    } else {
      // clic fuera de la selección: ancla a ese compás
      state.anchorBar = Math.max(0, Math.min(
        barAtClientX(e.clientX), Math.max(0, tb - state.numBars)));
      refreshSel();
      return;
    }
    wrap.setPointerCapture(e.pointerId);
    wrap.style.cursor = selDrag.mode === 'move' ? 'grabbing' : 'ew-resize';
    dragTo(e.clientX);
  });
  wrap.addEventListener('pointermove', e => {
    if (!state.result) return;
    if (selDrag) { dragTo(e.clientX); return; }
    const zone = hitZone(e.clientX);
    wrap.style.cursor = zone === 'move' ? 'grab'
      : zone ? 'ew-resize' : 'crosshair';
  });
  const endDrag = () => {
    if (!selDrag) return;
    selDrag = null;
    wrap.style.cursor = 'crosshair';
    if (state.result) { drawWave(); updateReadouts(); }
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
}

// ── Salto a un sample aleatorio ─────────────────────────────
function randomBar() {
  if (!state.result) return;
  const maxAnchor = Math.max(0, totalBars() - state.numBars);
  let next = maxAnchor ? Math.floor(Math.random() * (maxAnchor + 1)) : 0;
  if (maxAnchor > 0 && next === state.anchorBar)
    next = (next + 1 + Math.floor(Math.random() * maxAnchor)) % (maxAnchor + 1);
  state.anchorBar = next;

  // Con zoom activo, centra la nueva selección si queda fuera de pantalla.
  const range = selRange();
  const view = viewWindow();
  if (range.startSec < view.start || range.endSec > view.end) {
    const center = (range.startSec + range.endSec) / 2;
    state.viewStart = Math.max(0, Math.min(
      center - view.duration / 2, view.maxStart));
  }
  peaksCache = null;
  buildChordStrip();
  refreshSel();
  updateZoomUI();
}

// ── Wiring ──────────────────────────────────────────────────
function wireEditor() {
  els.btnLoop.addEventListener('click', () => {
    state.loopT0 = null;
    if (state.playing) stopLoop();
    else { audioCtx().resume(); startLoop(); }
  });
  els.btnExport.addEventListener('click', exportCut);
  els.btnNew.addEventListener('click', () => {
    stopLoop();
    state.result = null;
    state.pcm = null;
    state.audioBuffer = null;
    peaksCache = null;
    els.editor.hidden = true;
    els.transport.hidden = true;
    els.metrics.hidden = true;
    els.btnRandom.disabled = true;
    els.dzFile.hidden = true;
    els.dropzone.hidden = false;
    els.sourceName.textContent = 'NO AUDIO LOADED';
    els.sourceStatus.textContent = 'READY FOR INPUT';
    els.sourceLed.classList.remove('ready');
    setWorkflow('source');
    els.fileInput.click();
  });
  els.barsSlider.addEventListener('input', () => {
    const snapped = snapBars(+els.barsSlider.value);
    els.barsSlider.value = snapped;
    state.numBars = snapped;
    refreshSel();
  });
  els.btnZoomIn.addEventListener('click', () => zoomStep(1));
  els.btnZoomOut.addEventListener('click', () => zoomStep(-1));
  els.btnZoomFit.addEventListener('click', () => setZoom(1));
  els.btnRandom.addEventListener('click', randomBar);
  els.panSlider.addEventListener('input', () => {
    const view = viewWindow();
    state.viewStart = +els.panSlider.value / 1000 * view.maxStart;
    renderView();
  });
  els.waveWrap.addEventListener('wheel', e => {
    if (!state.result || !(e.ctrlKey || state.zoom > 1)) return;
    e.preventDefault();
    const view = viewWindow();
    const focus = view.start + Math.max(0, Math.min(1, canvasX(e.clientX) / els.waveWrap.clientWidth)) * view.duration;
    const current = ZOOM_LEVELS.reduce((best, z) =>
      Math.abs(z - state.zoom) < Math.abs(best - state.zoom) ? z : best, 1);
    setZoom(e.deltaY < 0 ? Math.min(16, current * 1.5) : Math.max(1, current / 1.5), focus);
  }, { passive: false });
  wireWaveDrag();
  window.addEventListener('resize', () => { if (state.result) drawWave(); });
}

wireDropzone();
wireEditor();
