// Vocabulario BTC de 170 clases (port de src/analysis/ChordVocab.cpp):
// orden EXACTO de btc_src/features.py — root-major, "maj" sin sufijo.
const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const QUALITIES = ['min', 'maj', 'dim', 'aug', 'min6', 'maj6', 'min7', 'minmaj7',
                   'maj7', '7', 'dim7', 'hdim7', 'sus2', 'sus4'];

export const VOCAB = (() => {
  const v = [];
  for (const r of ROOTS)
    for (let q = 0; q < 14; ++q)
      v.push(q === 1 ? r : r + ':' + QUALITIES[q]);
  v.push('X');   // 168
  v.push('N');   // 169
  return v;
})();

const DISPLAY_Q = {
  min: 'm', dim: 'dim', aug: 'aug', min6: 'm6', maj6: '6', min7: 'm7',
  minmaj7: 'm(maj7)', maj7: 'maj7', 7: '7', dim7: 'dim7', hdim7: 'm7b5',
  sus2: 'sus2', sus4: 'sus4',
};

export function toDisplay(btc) {
  if (btc === 'N' || btc === 'X') return btc;
  const colon = btc.indexOf(':');
  if (colon === -1) return btc;                       // bare root = maj
  const root = btc.slice(0, colon), q = btc.slice(colon + 1);
  return root + (DISPLAY_Q[q] ?? ':' + q);
}
