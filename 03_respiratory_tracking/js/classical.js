// classical.js — Metode A: Lucas-Kanade optical flow pada titik fitur di ROI bahu.
//
// Alur (sesuai rancangan yang disepakati):
//   1. ROI dipilih manual (seret di frame pertama) atau pakai kotak default.
//   2. Di dalam ROI: grayscale + CLAHE (tahan perubahan cahaya).
//   3. goodFeaturesToTrack -> deteksi titik fitur yang mudah dilacak.
//   4. calcOpticalFlowPyrLK -> lacak titik antar dua frame berurutan.
//   5. Forward-backward check: titik yang posisi baliknya jauh dari asal dibuang.
//   6. delta-y = median pergeseran vertikal titik yang valid (dua frame berurutan).
//   7. cumulative sum -> y(t). Deteksi ulang tidak membuat loncatan karena delta
//      hanya dihitung untuk titik yang sama di dua frame berurutan.
//
// Keluaran = antarmuka yang sama dengan pose.js: method step(frame, t) mengembalikan
// { y, ok } + titik/ROI untuk digambar. main.js bisa menukar A/B tanpa percabangan.
//
// PENTING: tiap cv.Mat yang dibuat per frame WAJIB di-delete() untuk mencegah
// kebocoran memori di sesi panjang.

export const CLASSICAL_CFG = {
  maxCorners: 80,          // jumlah maksimum titik fitur
  qualityLevel: 0.03,      // ambang kualitas sudut (relatif ke nilai eigen terbaik)
  minDistance: 8,          // jarak minimum antar titik (piksel)
  blockSize: 7,            // ukuran jendela deteksi sudut
  lkWinSize: 21,           // ukuran jendela Lucas-Kanade (piksel)
  lkMaxLevel: 3,           // jumlah level piramida
  fbMaxError: 2.5,         // ambang forward-backward error (piksel); > ini = buang
  minValidPoints: 5,       // minimal titik valid agar frame dianggap cukup untuk median
  minValidRatio: 0.15,     // rasio minimum titik valid sebelum redeteksi dini
  redetectEvery: 30,       // redeteksi tiap N frame (jaga titik tidak habis)
  claheClip: 2.0,          // clip limit CLAHE
  claheTile: 8,            // ukuran tile CLAHE
  normalization: false,    // Metode A TANPA normalisasi (ROI konstan, tidak mengubah bentuk)
  scale: 1.0,              // pembagi opsional bila uji dengan/tanpa normalisasi ingin dibanding
};

export class ClassicalTracker {
  constructor(cfg = {}) {
    this.cfg = { ...CLASSICAL_CFG, ...cfg };
    this.initialized = false;
    this.roi = null;         // {x, y, w, h} dalam piksel frame
    this.prevGray = null;    // cv.Mat grayscale frame sebelumnya (ROI)
    this.prevPts = null;     // cv.Mat (N x 1 x 2) posisi titik frame sebelumnya
    this.accumY = 0;         // cumulative sum delta-y
    this.frameCount = 0;
    this.lastY = 0;          // nilai y terakhir (untuk dipakai main.js)
    this.clahe = new cv.CLAHE(this.cfg.claheClip, new cv.Size(this.cfg.claheTile, this.cfg.claheTile));
  }

  // Atur ROI (dari klik/seret UI atau kotak default). x,y,w,h dalam piksel.
  setRoi(x, y, w, h) {
    const rx = w < 0 ? x + w : x;
    const ry = h < 0 ? y + h : y;
    this.roi = {
      x: Math.round(rx),
      y: Math.round(ry),
      w: Math.max(1, Math.round(Math.abs(w))),
      h: Math.max(1, Math.round(Math.abs(h))),
    };
    this.reset();
  }

  reset() {
    this.initialized = false;
    this.releasePrev();
    this.accumY = 0;
    this.frameCount = 0;
    this.lastY = 0;
  }

  releasePrev() {
    if (this.prevGray) { this.prevGray.delete(); this.prevGray = null; }
    if (this.prevPts) { this.prevPts.delete(); this.prevPts = null; }
  }

  // Ambil citra ROI dari frame (mat RGBA dari kamera), ubah ke grayscale + CLAHE.
  extractRoiGray(frameMat) {
    const r = this.roi;
    // clamp agar tidak keluar batas frame
    const x = Math.max(0, Math.min(r.x, frameMat.cols - 1));
    const y = Math.max(0, Math.min(r.y, frameMat.rows - 1));
    const w = Math.max(1, Math.min(r.w, frameMat.cols - x));
    const h = Math.max(1, Math.min(r.h, frameMat.rows - y));

    const roi = frameMat.roi(new cv.Rect(x, y, w, h));
    let gray;
    if (roi.channels() === 4 || roi.channels() === 3) {
      gray = new cv.Mat();
      cv.cvtColor(roi, gray, roi.channels() === 4 ? cv.COLOR_RGBA2GRAY : cv.COLOR_RGB2GRAY);
    } else {
      gray = roi.clone();
    }
    roi.delete();

    // CLAHE pada grayscale (tahan cahaya)
    const equalized = new cv.Mat();
    this.clahe.apply(gray, equalized);
    gray.delete();

    // simpan ukuran ROI efektif untuk mapping koordinat
    this._roiOff = { x, y, w, h };
    return equalized;
  }

  // Deteksi titik fitur baru di dalam citra grayscale (sudah di-offset ke ROI).
  detectPoints(gray) {
    const pts = new cv.Mat();
    const mask = new cv.Mat();
    cv.goodFeaturesToTrack(
      gray,
      pts,
      this.cfg.maxCorners,
      this.cfg.qualityLevel,
      this.cfg.minDistance,
      mask,              // mask kosong = seluruh ROI
      this.cfg.blockSize,
      false,             // useHarrisDetector
      0.04               // k
    );
    mask.delete();
    return pts;
  }

  // Satu langkah: proses frame + timestamp, kembalikan { y, ok, points }.
  // points = array [x, y] (koordinat frame penuh) untuk digambar.
  step(frameMat, t) {
    if (!this.roi) return { y: null, ok: false, points: [] };
    this.frameCount++;

    const gray = this.extractRoiGray(frameMat);

    // inisialisasi / redeteksi titik
    const needRedetect =
      !this.initialized ||
      (this.prevPts && this.prevPts.rows < this.cfg.maxCorners * this.cfg.minValidRatio) ||
      (this.frameCount % this.cfg.redetectEvery === 0);

    if (needRedetect) {
      this.releasePrev();
      this.prevGray = gray; // ambil alih kepemilikan gray
      this.prevPts = this.detectPoints(gray);
      this.initialized = true;
      // tidak ada delta pada frame ini (titik baru mulai berkontribusi frame berikutnya)
      return {
        y: this.lastY,
        ok: this.prevPts.rows > 0,
        points: this.pointsForDraw(this.prevPts),
      };
    }

    // lacak titik dari frame sebelumnya ke sekarang
    const nextPts = new cv.Mat();
    const status = new cv.Mat();
    const err = new cv.Mat();
    cv.calcOpticalFlowPyrLK(
      this.prevGray, gray,
      this.prevPts, nextPts,
      status, err,
      new cv.Size(this.cfg.lkWinSize, this.cfg.lkWinSize),
      this.cfg.lkMaxLevel
    );

    // forward-backward check: lacak balik nextPts -> prevGray
    const backPts = new cv.Mat();
    const backStatus = new cv.Mat();
    const backErr = new cv.Mat();
    cv.calcOpticalFlowPyrLK(
      gray, this.prevGray,
      nextPts, backPts,
      backStatus, backErr,
      new cv.Size(this.cfg.lkWinSize, this.cfg.lkWinSize),
      this.cfg.lkMaxLevel
    );

    // hitung delta-y median dari titik yang valid (status=1 & FB error < ambang)
    const deltas = [];
    const validPoints = [];
    const n = this.prevPts.rows;
    for (let i = 0; i < n; i++) {
      const s = status.ucharAt(i);
      if (s !== 1) continue;
      // FB error = jarak antara titik asal dan titik balik
      const dx = this.prevPts.data32F[i * 2] - backPts.data32F[i * 2];
      const dy = this.prevPts.data32F[i * 2 + 1] - backPts.data32F[i * 2 + 1];
      const fbErr = Math.sqrt(dx * dx + dy * dy);
      if (fbErr > this.cfg.fbMaxError) continue;
      // delta-y = pergeseran vertikal frame ini
      const dyForward = nextPts.data32F[i * 2 + 1] - this.prevPts.data32F[i * 2 + 1];
      deltas.push(dyForward);
      validPoints.push([this._roiOff.x + nextPts.data32F[i * 2], this._roiOff.y + nextPts.data32F[i * 2 + 1]]);
    }

    // median delta-y (tahan outlier)
    let medianDy = 0;
    if (deltas.length > 0) {
      deltas.sort((a, b) => a - b);
      const mid = Math.floor(deltas.length / 2);
      medianDy = deltas.length % 2 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2;
    }

    // cumulative sum (tanda positif = bahu turun bila y membesar di koordinat gambar;
    // arah dinormalisasi di main.js agar naik-turun napas konsisten)
    this.accumY += medianDy;
    this.lastY = this.accumY;

    // siapkan frame berikutnya
    const ok = deltas.length >= this.cfg.minValidPoints;
    if (ok) {
      this.prevGray.delete();
      this.prevGray = gray; // ambil alih
      // update prevPts = titik yang valid saja (yang lolos FB)
      const goodPts = new cv.Mat(validPoints.length, 1, cv.CV_32FC2);
      for (let i = 0; i < validPoints.length; i++) {
        goodPts.data32F[i * 2] = validPoints[i][0] - this._roiOff.x;
        goodPts.data32F[i * 2 + 1] = validPoints[i][1] - this._roiOff.y;
      }
      this.prevPts.delete();
      this.prevPts = goodPts;
    } else {
      // terlalu sedikit titik valid -> redeteksi frame berikutnya
      this.releasePrev();
      gray.delete();
      this.initialized = false;
    }

    // bersihkan mat sementara
    nextPts.delete();
    status.delete();
    err.delete();
    backPts.delete();
    backStatus.delete();
    backErr.delete();

    return { y: this.lastY, ok, points: validPoints };
  }

  // titik untuk digambar (koordinat frame penuh)
  pointsForDraw(ptsMat) {
    const out = [];
    const off = this._roiOff || { x: 0, y: 0 };
    for (let i = 0; i < ptsMat.rows; i++) {
      out.push([off.x + ptsMat.data32F[i * 2], off.y + ptsMat.data32F[i * 2 + 1]]);
    }
    return out;
  }

  getRoiRect() {
    return this.roi ? { ...this.roi } : null;
  }

  dispose() {
    this.releasePrev();
    if (this.clahe && this.clahe.delete) this.clahe.delete();
  }
}
