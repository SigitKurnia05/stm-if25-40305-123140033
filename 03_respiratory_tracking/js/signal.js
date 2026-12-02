// signal.js — pipeline sinyal napas (preprocessing + estimasi laju).
//
// Urutan (rancangan pipeline):
//   1. binning     : rata-rata semua sampel dalam tiap bin 0,1 detik (10 Hz) berbasis
//                    timestamp (anti-alias + resample independen FPS). Bin kosong diinterpolasi.
//   2. spike clamp : redam lonjakan mendadak (gerak badan tiba-tiba) berbasis MAD (robust sigma)
//                    pada beda antar-sampel agar tidak merusak filter atau menggepengkan grafik.
//   3. detrend     : regresi linear, buang drift/baseline badan bergeser.
//   4. band-pass   : Butterworth zero-phase (filtfilt) 0,1–0,7 Hz (setara 6–42 napas/menit),
//                    tanpa pergeseran fase & minim transien tepi sehingga siap dalam 15 detik.
//   5. smoothing   : moving average simetris ringan (0,5 detik) agar puncak gelombang mulus.
//   6. estimasi    : FFT (Hann + zero-pad 512 + interpolasi parabola) + peak counting
//                    (dengan jarak minimal antar-puncak 1,4 detik) + skor kualitas spektral.
//
// Semua parameter terkumpul di DEFAULT_CFG supaya mudah diubah saat eksperimen
// dan dijelaskan di README.

import { filtfiltBandPass, fftMagnitude, hannWindow } from './dsp.js';

export const DEFAULT_CFG = {
  fsTarget: 10,          // Hz — grid output (bin = 0,1 detik)
  binSec: 0.1,           // detik — lebar tiap bin area-averaging (= 1/fsTarget)
  fLow: 0.1,             // Hz — batas bawah napas (6 napas/menit)
  fHigh: 0.7,            // Hz — batas atas napas (42 napas/menit)
  filterOrder: 2,        // orde Butterworth per lintasan (filtfilt -> efektif orde 4)
  smoothN: 5,            // sampel moving average simetris (0,5 detik @ 10 Hz)
  spikeSigma: 4.5,       // ambang robust sigma (MAD) untuk meredam lonjakan gerak mendadak
  maxMotionRatio: 0.12,  // bila >12% sampel dalam jendela terpotong lonjakan -> tandai gerak
  warmupSec: 0,          // zero-phase filtfilt dengan reflect padding tidak butuh warmup panjang
  minWindowSec: 15,      // detik minimal jendela sebelum angka pertama ditampilkan
  windowSec: 30,         // detik jendela estimasi penuh
  fftSize: 512,          // zero-pad FFT
  peakThreshold: 0.25,   // faktor std untuk deteksi puncak lokal
  minPeakDistSec: 1.4,   // jarak minimal antar-puncak (detik, batas atas ~42,8 bpm)
  peakToMedianMin: 8.0,  // rasio daya puncak/median minimal agar sinyal dianggap "ok"
};

// --- status ketersediaan data ---------------------------------------------
// 0 = belum cukup (collecting), 1 = estimasi awal (15-30s), 2 = estimasi penuh (>=30s)
function availability(duration, cfg) {
  const t = duration;
  if (t < cfg.warmupSec + cfg.minWindowSec) return 0;
  if (t < cfg.warmupSec + cfg.windowSec) return 1;
  return 2;
}

function median(arr) {
  if (arr.length === 0) return 0;
  const s = Array.from(arr).sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Regresi linear least-squares y = a t + b; kembalikan residu (y - garis).
function linearDetrend(y) {
  const n = y.length;
  if (n < 2) return new Float64Array(y);
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = i;
    sx += x; sy += y[i]; sxx += x * x; sxy += x * y[i];
  }
  const denom = n * sxx - sx * sx;
  if (denom === 0) return new Float64Array(y);
  const a = (n * sxy - sx * sy) / denom;
  const b = (sy - a * sx) / n;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = y[i] - (a * i + b);
  return out;
}

// Redam lonjakan mendadak (gerak badan/bahu tiba-tiba) berbasis MAD pada delta antar-sampel.
// Napas normal yang halus tidak terpotong; lonjakan > spikeSigma * robustSigma dipangkas.
function clampMotionSpikes(y, spikeSigma) {
  const n = y.length;
  if (n < 6 || !spikeSigma || spikeSigma <= 0) {
    return { cleaned: Float64Array.from(y), motionRatio: 0 };
  }

  const diffs = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) diffs[i] = y[i + 1] - y[i];

  const med = median(diffs);
  const absDev = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) absDev[i] = Math.abs(diffs[i] - med);
  const mad = median(absDev);
  const robustSigma = 1.4826 * mad;

  // Jika sinyal nyaris datar sempurna (robustSigma ~ 0), lewati pemangkasan
  if (robustSigma < 1e-7) {
    return { cleaned: Float64Array.from(y), motionRatio: 0 };
  }

  const limit = spikeSigma * robustSigma;
  const cleaned = new Float64Array(n);
  cleaned[0] = y[0];
  let clampedCount = 0;
  for (let i = 0; i < n - 1; i++) {
    const d = diffs[i] - med;
    let cd = diffs[i];
    if (Math.abs(d) > limit) {
      cd = med + Math.sign(d) * limit;
      clampedCount++;
    }
    cleaned[i + 1] = cleaned[i] + cd;
  }

  return { cleaned, motionRatio: clampedCount / (n - 1) };
}

// Moving average simetris (zero-phase) agar tidak menggeser puncak gelombang.
function movingAverageCentered(x, win) {
  const n = x.length;
  if (win <= 1 || n < 2) return Float64Array.from(x);
  const half = Math.floor(win / 2);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n - 1, i + half);
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += x[j];
    out[i] = sum / (hi - lo + 1);
  }
  return out;
}

// Binning berbasis waktu: rata-rata semua sampel dalam tiap bin binSec detik.
// Ini anti-alias yang benar (lebar bin tetap dalam waktu, bukan jumlah frame).
// Bin kosong diisi interpolasi linear dari bin bertetangga.
function binAverage(times, y, binSec) {
  const t0 = times[0];
  const nBin = Math.max(2, Math.floor((times[times.length - 1] - t0) / binSec) + 1);
  const acc = new Float64Array(nBin);
  const cnt = new Float64Array(nBin);
  for (let i = 0; i < times.length; i++) {
    const k = Math.floor((times[i] - t0) / binSec);
    if (k < 0 || k >= nBin) continue;
    acc[k] += y[i];
    cnt[k] += 1;
  }
  const out = new Float64Array(nBin);
  for (let k = 0; k < nBin; k++) out[k] = cnt[k] > 0 ? acc[k] / cnt[k] : NaN;

  // isi bin kosong dengan interpolasi linear dari tetangga non-NaN
  for (let k = 0; k < nBin; k++) {
    if (!Number.isNaN(out[k])) continue;
    let lo = k - 1, hi = k + 1;
    while (lo >= 0 && Number.isNaN(out[lo])) lo--;
    while (hi < nBin && Number.isNaN(out[hi])) hi++;
    if (lo >= 0 && hi < nBin) {
      out[k] = out[lo] + (out[hi] - out[lo]) * (k - lo) / (hi - lo);
    } else if (lo >= 0) {
      out[k] = out[lo];
    } else if (hi < nBin) {
      out[k] = out[hi];
    } else {
      out[k] = 0;
    }
  }
  return out;
}

// Hitung frekuensi puncak via interpolasi parabola di sekitar bin k.
function parabolicPeak(mag, k) {
  if (k <= 0 || k >= mag.length - 1) return k;
  const a = mag[k - 1], b = mag[k], c = mag[k + 1];
  const denom = a - 2 * b + c;
  if (denom === 0) return k;
  return k + 0.5 * (a - c) / denom;
}

export class SignalPipeline {
  constructor(cfg = {}) {
    this.cfg = { ...DEFAULT_CFG, ...cfg };
    this.samples = []; // [{t, y}]
  }

  // Tambah satu nilai sinyal dari frame (t dalam detik, y nilai mentah).
  addSample(t, y) {
    this.samples.push({ t, y });
    // simpan sedikit margin ekstra di luar jendela 30s agar padding tepi tetap kaya konteks
    const horizon = this.cfg.windowSec + this.cfg.warmupSec + 6;
    while (this.samples.length > 1 && t - this.samples[0].t > horizon) {
      this.samples.shift();
    }
  }

  get duration() {
    if (this.samples.length < 2) return 0;
    return this.samples[this.samples.length - 1].t - this.samples[0].t;
  }

  // status ketersediaan: 0 collecting (<15s), 1 estimasi awal (15-30s), 2 penuh (>=30s)
  get availability() {
    return availability(this.duration, this.cfg);
  }

  get ready() {
    return this.availability >= 1;
  }

  reset() { this.samples = []; }

  // Jalankan seluruh pipeline; kembalikan tiap tahap (untuk bukti sebelum/sesudah)
  // plus estimasi laju (sesudah & sebelum preprocessing).
  process() {
    const cfg = this.cfg;
    const n = this.samples.length;
    if (n < 2) return null;

    const times = this.samples.map((s) => s.t);
    const raw = this.samples.map((s) => s.y);

    // 1. binning berbasis waktu (anti-alias + resample jadi satu)
    const binned = binAverage(times, raw, cfg.binSec);

    // 2. redam lonjakan gerak mendadak (spike clamp berbasis MAD)
    const { cleaned, motionRatio } = clampMotionSpikes(binned, cfg.spikeSigma);

    // 3. detrend linear
    const detrended = linearDetrend(cleaned);
    const rawDetrended = linearDetrend(binned);

    // 4. band-pass Butterworth zero-phase (filtfilt maju-mundur)
    const filtered = filtfiltBandPass(detrended, cfg.fLow, cfg.fHigh, cfg.fsTarget, cfg.filterOrder);

    // buang warmup (default 0 karena zero-phase reflect padding sudah bebas transien awal)
    const warmupSamples = Math.floor(cfg.warmupSec * cfg.fsTarget);
    const start = Math.min(warmupSamples, filtered.length);

    // 5. smoothing simetris ringan pada sisa sinyal
    const trimmed = filtered.slice(start);
    const smoothed = movingAverageCentered(trimmed, cfg.smoothN);

    // 6. jendela estimasi = 30 detik terakhir
    const winSamples = cfg.windowSec * cfg.fsTarget;
    const ws = smoothed.length > winSamples ? smoothed.slice(smoothed.length - winSamples) : smoothed;
    const rawWin = binned.length > ws.length ? binned.slice(binned.length - ws.length) : binned;
    const rawDetWin = rawDetrended.length > ws.length ? rawDetrended.slice(rawDetrended.length - ws.length) : rawDetrended;

    const stages = {
      raw,
      binned,
      cleaned,
      detrended,
      rawDetrended,
      filtered,
      smoothed,
      window: ws,
      rawWindow: rawWin,
      rawDetrendedWindow: rawDetWin,
      tBinned: Array.from({ length: binned.length }, (_, i) => i * cfg.binSec),
      tWindow: Array.from({ length: ws.length }, (_, i) => i * cfg.binSec),
    };

    const motionDetected = motionRatio > cfg.maxMotionRatio;
    const bpm = {
      ...estimateBpm(ws, cfg),
      motionRatio,
      motionDetected,
    };
    const rawBpm = estimateBpm(rawWin, cfg);

    return { stages, bpm, rawBpm, availability: this.availability };
  }
}

// Estimasi laju napas dari jendela sinyal.
// Mengembalikan { fftBpm, peakBpm, peakIndices, peakFreq, quality, peakToMedian }.
export function estimateBpm(window, cfg = DEFAULT_CFG) {
  const fs = cfg.fsTarget;
  const n = window.length;
  if (n < 4) {
    return {
      fftBpm: 0,
      peakBpm: null,
      peakIndices: [],
      peakFreq: 0,
      quality: 'low',
      peakToMedian: 0,
    };
  }

  // -- FFT dengan Hann + zero-pad --
  const fftN = cfg.fftSize;
  const buf = new Float64Array(fftN);
  const w = hannWindow(n);
  // Kurangi rata-rata jendela agar komponen DC tidak bocor ke pita rendah saat evaluasi sinyal mentah
  let mean = 0;
  for (let i = 0; i < n; i++) mean += window[i];
  mean /= n;
  for (let i = 0; i < n; i++) buf[i] = (window[i] - mean) * w[i];

  const mag = fftMagnitude(buf); // panjang fftN/2 + 1
  const binHz = fs / fftN;

  // cari puncak hanya di band napas (default 0,1–0,7 Hz)
  const fLoSearch = cfg.fLow > 0 ? cfg.fLow : 0.1;
  const fHiSearch = cfg.fHigh > 0 ? cfg.fHigh : 0.7;
  const kLo = Math.max(1, Math.floor(fLoSearch / binHz));
  const kHi = Math.min(mag.length - 1, Math.ceil(fHiSearch / binHz));
  let kPeak = kLo;
  for (let k = kLo; k <= kHi; k++) {
    if (mag[k] > mag[kPeak]) kPeak = k;
  }
  const peakIdx = parabolicPeak(mag, kPeak);
  const peakFreq = Math.max(fLoSearch, Math.min(fHiSearch, peakIdx * binHz));
  const fftBpm = peakFreq * 60;

  // -- kualitas: rasio daya puncak (di sekitar puncak) vs median daya band --
  const band = Array.from(mag.slice(kLo, kHi + 1));
  const med = median(band);
  const kCenter = Math.round(peakIdx);
  const lo = Math.max(kLo, kCenter - 1);
  const hi = Math.min(kHi, kCenter + 1);
  let peakPower = 0;
  for (let k = lo; k <= hi; k++) peakPower = Math.max(peakPower, mag[k] * mag[k]);
  const medPower = med * med;
  const peakToMedian = medPower > 0 ? peakPower / medPower : 0;
  const quality = peakToMedian < cfg.peakToMedianMin ? 'low' : 'ok';

  // -- peak counting (pembanding domain waktu + titik puncak untuk visualisasi) --
  const { peakBpm, peakIndices } = peakCounting(
    window,
    fs,
    cfg.peakThreshold,
    cfg.minPeakDistSec ?? 1.4
  );

  return { fftBpm, peakBpm, peakIndices, peakFreq, quality, peakToMedian };
}

// Hitung BPM dari median jarak antar-puncak lokal di atas ambang adaptif,
// dengan jarak refrakter minimal antar-puncak agar puncak ganda tidak terhitung dua kali.
function peakCounting(x, fs, thresholdFactor, minDistSec = 1.4) {
  const n = x.length;
  if (n < 3) return { peakBpm: null, peakIndices: [] };
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  let vari = 0;
  for (let i = 0; i < n; i++) vari += (x[i] - mean) * (x[i] - mean);
  const std = Math.sqrt(vari / n);
  if (std < 1e-9) return { peakBpm: null, peakIndices: [] };
  const thresh = mean + thresholdFactor * std;

  const minDist = Math.max(1, Math.round(minDistSec * fs));
  const peaks = [];
  for (let i = 1; i < n - 1; i++) {
    if (x[i] > x[i - 1] && x[i] >= x[i + 1] && x[i] > thresh) {
      if (peaks.length === 0 || i - peaks[peaks.length - 1] >= minDist) {
        peaks.push(i);
      } else if (x[i] > x[peaks[peaks.length - 1]]) {
        // Pertahankan puncak yang lebih tinggi bila dua calon berdekatan
        peaks[peaks.length - 1] = i;
      }
    }
  }
  if (peaks.length < 2) return { peakBpm: null, peakIndices: peaks };

  const intervals = [];
  for (let i = 1; i < peaks.length; i++) intervals.push(peaks[i] - peaks[i - 1]);
  const medInterval = median(intervals);
  const secPerBreath = medInterval / fs;
  return { peakBpm: secPerBreath > 0 ? 60 / secPerBreath : null, peakIndices: peaks };
}
