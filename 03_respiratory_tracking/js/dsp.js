// dsp.js — primitif DSP mandiri (tanpa dependensi eksternal).
//
// Di browser tidak ada scipy/numpy, jadi filter Butterworth ditulis manual
// sebagai kaskade biquad (direct form I), dilengkapi filtfilt (zero-phase
// maju-mundur dengan reflect padding) dan FFT radix-2 manual.
//
// Dipakai oleh signal.js untuk preprocessing + estimasi laju napas.

// ---------------------------------------------------------------------------
// Butterworth biquad (koefisien mengikuti RBJ audio EQ cookbook)
// ---------------------------------------------------------------------------

// Koefisien low-pass Butterworth untuk satu biquad pada frekuensi sudut fc.
// order=2 -> Q = 1/sqrt(2). order=4 -> dua biquad dengan Q berbeda (lihat di bawah).
function biquadLowPass(fc, fs, Q = 0.7071067811865476) {
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Q);
  const a0 = 1 + alpha;
  const b0 = ((1 - cosW) / 2) / a0;
  const b1 = (1 - cosW) / a0;
  const b2 = ((1 - cosW) / 2) / a0;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;
  return { b0, b1, b2, a1, a2 };
}

// Koefisien high-pass Butterworth untuk satu biquad.
function biquadHighPass(fc, fs, Q = 0.7071067811865476) {
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Q);
  const a0 = 1 + alpha;
  const b0 = ((1 + cosW) / 2) / a0;
  const b1 = (-(1 + cosW)) / a0;
  const b2 = ((1 + cosW) / 2) / a0;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;
  return { b0, b1, b2, a1, a2 };
}

// Susun kaskade biquad untuk low-pass/high-pass orde 2 atau 4.
// order=2 -> 1 biquad (Q=0.7071). order=4 -> 2 biquad (Q=0.5412 dan 1.3066),
// sesuai standar faktorisasi Butterworth orde 4.
function butterworth(kind, fc, fs, order = 2) {
  const Qs = order === 4 ? [0.541196100146197, 1.3065629648763766] : [0.7071067811865476];
  const make = kind === 'low' ? biquadLowPass : biquadHighPass;
  return Qs.map((Q) => make(fc, fs, Q));
}

// Biquad tunggal, direct form I: y[n] = b0 x[n] + b1 x[n-1] + b2 x[n-2] - a1 y[n-1] - a2 y[n-2]
class Biquad {
  constructor(c) {
    this.c = c;
    this.x1 = 0; this.x2 = 0;
    this.y1 = 0; this.y2 = 0;
  }
  process(x) {
    const c = this.c;
    const y = c.b0 * x + c.b1 * this.x1 + c.b2 * this.x2 - c.a1 * this.y1 - c.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
  reset() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
}

// Kaskade biquad: keluaran satu biquad jadi masukan biquad berikutnya.
class CascadeFilter {
  constructor(sections) {
    this.sections = sections.map((c) => new Biquad(c));
  }
  process(x) {
    let v = x;
    for (const s of this.sections) v = s.process(v);
    return v;
  }
  reset() { for (const s of this.sections) s.reset(); }
}

// Band-pass = high-pass (buang drift) + low-pass (buang jitter) di-kaskade.
// fcLow dan fcHigh boleh 0 artinya sisi itu dilewati.
function butterworthBandPass(fcLow, fcHigh, fs, order = 2) {
  const sections = [];
  if (fcLow > 0) sections.push(...butterworth('high', fcLow, fs, order));
  if (fcHigh > 0) sections.push(...butterworth('low', fcHigh, fs, order));
  return new CascadeFilter(sections);
}

// Filter band-pass maju-mundur (zero-phase / filtfilt) dengan odd-reflection padding.
// Kelebihan dibanding 1 arah:
//   - Tidak menggeser fase (puncak sinyal terfilter sejajar dengan puncak napas asli).
//   - Meminimalkan transien tepi sehingga tidak perlu membuang warmup panjang (12 detik).
//   - Redaman stopband dua kali lebih tajam.
function filtfiltBandPass(x, fcLow, fcHigh, fs, order = 2) {
  const n = x.length;
  if (n < 4 || (fcLow <= 0 && fcHigh <= 0)) return Float64Array.from(x);

  const pad = Math.min(n - 1, Math.max(12, Math.round(3 * fs)));
  const m = n + 2 * pad;
  const ext = new Float64Array(m);

  // Odd-reflection padding (seperti scipy.signal.filtfilt) menjaga kontinuitas nilai & kemiringan
  const x0 = x[0];
  const xLast = x[n - 1];
  for (let i = 0; i < pad; i++) {
    ext[i] = 2 * x0 - x[pad - i];
  }
  for (let i = 0; i < n; i++) {
    ext[pad + i] = x[i];
  }
  for (let i = 0; i < pad; i++) {
    ext[pad + n + i] = 2 * xLast - x[n - 2 - i];
  }

  // Lintasan maju
  const fwdFilter = butterworthBandPass(fcLow, fcHigh, fs, order);
  const fwd = new Float64Array(m);
  for (let i = 0; i < m; i++) fwd[i] = fwdFilter.process(ext[i]);

  // Lintasan mundur
  const bwdFilter = butterworthBandPass(fcLow, fcHigh, fs, order);
  const bwd = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) bwd[i] = bwdFilter.process(fwd[i]);

  return bwd.slice(pad, pad + n);
}

// ---------------------------------------------------------------------------
// FFT radix-2 (iteratif, Cooley-Tukey) — dipakai untuk estimasi laju via spektrum
// ---------------------------------------------------------------------------

// Transformasi in-place. re/im bertipe Float64Array dengan panjang pangkat 2.
function fft(re, im) {
  const n = re.length;
  // bit-reversal
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = i + j + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

// Magnitudo spektrum satu sisi dari sinyal nyata.
// samples: Float32Array/Array dengan panjang pangkat 2.
// Mengembalikan Float32Array magnitude [0 .. n/2] (termasuk Nyquist).
function fftMagnitude(samples) {
  const n = samples.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = samples[i];
  fft(re, im);
  const half = n / 2 + 1;
  const mag = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    mag[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
  }
  return mag;
}

// Jendela Hann (simetris) — mengurangi spectral leakage sebelum FFT.
function hannWindow(n) {
  const w = new Float64Array(n);
  if (n <= 1) {
    if (n === 1) w[0] = 1;
    return w;
  }
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  return w;
}

export {
  butterworth,
  butterworthBandPass,
  filtfiltBandPass,
  CascadeFilter,
  Biquad,
  fft,
  fftMagnitude,
  hannWindow,
};
