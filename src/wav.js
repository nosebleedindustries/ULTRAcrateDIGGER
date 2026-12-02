// WAV: encode (export del corte) y decode (para tests en Node).
// Formato de trabajo: PCM 16-bit mono (export) — igual que dsp/WavFile.cpp.

export function encodeWav16(samples, sampleRate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; ++i) dv.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  dv.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);                    // PCM
  dv.setUint16(22, 1, true);                    // mono
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, 'data');
  dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; ++i) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    dv.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return buf;
}

// Corte sample-exacto [startSec, endSec) — igual que dsp::slice.
export function slice(samples, sampleRate, startSec, endSec) {
  const a = Math.max(0, Math.round(startSec * sampleRate));
  const b = Math.min(samples.length, Math.round(endSec * sampleRate));
  return samples.slice(a, b);
}

// Decode mínimo para tests: PCM 16/32f, mezcla a mono.
export function decodeWav(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const readStr = (off, n) => String.fromCharCode(...new Uint8Array(arrayBuffer, off, n));
  if (readStr(0, 4) !== 'RIFF' || readStr(8, 4) !== 'WAVE') throw new Error('no es WAV');
  let off = 12, fmt = null, data = null;
  while (off + 8 <= dv.byteLength) {
    const id = readStr(off, 4), size = dv.getUint32(off + 4, true);
    if (id === 'fmt ') {
      fmt = { format: dv.getUint16(off + 8, true), channels: dv.getUint16(off + 10, true),
              sampleRate: dv.getUint32(off + 12, true), bits: dv.getUint16(off + 22, true) };
    } else if (id === 'data') {
      data = { off: off + 8, size };
    }
    off += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV sin fmt/data');
  const nFrames = Math.floor(data.size / (fmt.bits / 8) / fmt.channels);
  const out = new Float64Array(nFrames);
  for (let i = 0; i < nFrames; ++i) {
    let acc = 0;
    for (let c = 0; c < fmt.channels; ++c) {
      const p = data.off + (i * fmt.channels + c) * (fmt.bits / 8);
      if (fmt.format === 1 && fmt.bits === 16) acc += dv.getInt16(p, true) / 32768;
      else if (fmt.format === 3 && fmt.bits === 32) acc += dv.getFloat32(p, true);
      else if (fmt.format === 1 && fmt.bits === 32) acc += dv.getInt32(p, true) / 2147483648;
      else throw new Error('formato WAV no soportado: ' + fmt.format + '/' + fmt.bits);
    }
    out[i] = acc / fmt.channels;
  }
  return { samples: out, sampleRate: fmt.sampleRate };
}
