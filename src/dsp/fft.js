// FFT radix-2 iterativa (port exacto de src/dsp/FFT.cpp del framework C++).
// Sin dependencias. Entrada/salida como pares de arrays re/im (float64).
export class FFT {
  constructor(n) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error('FFT: n debe ser potencia de 2');
    this.n = n;
    let bits = 0;
    while ((1 << bits) < n) ++bits;
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; ++i) {
      let r = 0;
      for (let b = 0; b < bits; ++b) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.twr = new Float64Array(n / 2);   // twiddles W_n^k = exp(-2πi k/n)
    this.twi = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; ++k) {
      const a = -2 * Math.PI * k / n;
      this.twr[k] = Math.cos(a);
      this.twi[k] = Math.sin(a);
    }
    this.wre = new Float64Array(n);
    this.wim = new Float64Array(n);
  }

  // in: {re, im} arrays de longitud n; out: {re, im} (puede ser el mismo)
  forward(inRe, inIm, outRe, outIm) {
    const n = this.n, rev = this.rev, wre = this.wre, wim = this.wim;
    for (let i = 0; i < n; ++i) { wre[i] = inRe[rev[i]]; wim[i] = inIm[rev[i]]; }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; ++k) {
          const twr = this.twr[k * step], twi = this.twi[k * step];
          const ir = i + k, jr = i + k + half;
          const tr = twr * wre[jr] - twi * wim[jr];
          const ti = twr * wim[jr] + twi * wre[jr];
          const ur = wre[ir], ui = wim[ir];
          wre[ir] = ur + tr; wim[ir] = ui + ti;
          wre[jr] = ur - tr; wim[jr] = ui - ti;
        }
      }
    }
    outRe.set(wre); outIm.set(wim);
  }
}
