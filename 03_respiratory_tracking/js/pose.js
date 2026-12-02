// pose.js — Metode B: Pelacakan bahu berbasis landmark pose (MediaPipe Pose Landmarker).
//
// Alur:
//   1. MediaPipe Pose Landmarker (runningMode: 'VIDEO') mendeteksi 33 landmark tubuh.
//   2. Ambil titik bahu kiri (#11) dan bahu kanan (#12).
//   3. Validasi visibility kedua bahu >= minVisibility & lebar bahu >= minShoulderWidth.
//   4. Hitung posisi vertikal rata-rata yMid = (left.y + right.y) / 2 (koordinat [0..1]).
//   5. Normalisasi terhadap lebar bahu yang dihaluskan EMA (scale-invariant terhadap jarak
//      kamera tanpa menyuntikkan jitter horizontal dari lebar bahu per-frame).
//   6. Balik tanda (y0 - yMid) / smoothWidth sehingga bahu naik (tarik napas) = sinyal naik.
//
// Antarmuka seragam dengan ClassicalTracker: step(videoOrSource, t, width, height) ->
// { y, ok, points, shoulders, width }.

const MEDIAPIPE_DIR = new URL('../vendor/mediapipe/', import.meta.url).href.replace(/\/$/, '');

export const POSE_CFG = {
  leftShoulderIdx: 11,
  rightShoulderIdx: 12,
  minVisibility: 0.45,
  minShoulderWidth: 0.05,     // minimal 5% lebar frame agar deteksi masuk akal
  widthEmaAlpha: 0.05,        // smoothing lebar bahu untuk normalisasi stabil
  minDetectionConfidence: 0.5,
  minPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
  modelPath: `${MEDIAPIPE_DIR}/pose_landmarker_lite.task`,
  wasmBasePath: MEDIAPIPE_DIR,
  bundlePath: '../vendor/mediapipe/vision_bundle.mjs',
};

/**
 * Ekstrak sinyal y(t) ternormalisasi dari landmark MediaPipe.
 * Dipisahkan sebagai fungsi murni agar bisa diuji unit di Node tanpa browser.
 */
export function extractShoulderSignal(landmarks, state, cfg = POSE_CFG, frameW = 1, frameH = 1) {
  if (!landmarks || landmarks.length === 0) {
    return { y: null, ok: false, points: [], shoulders: null, width: state.smoothWidth };
  }

  const lm = landmarks[0];
  const left = lm?.[cfg.leftShoulderIdx];
  const right = lm?.[cfg.rightShoulderIdx];
  if (!left || !right) {
    return { y: null, ok: false, points: [], shoulders: null, width: state.smoothWidth };
  }

  const visL = left.visibility ?? 1;
  const visR = right.visibility ?? 1;
  if (visL < cfg.minVisibility || visR < cfg.minVisibility) {
    return { y: null, ok: false, points: [], shoulders: null, width: state.smoothWidth };
  }

  const dx = right.x - left.x;
  const dy = right.y - left.y;
  const width = Math.hypot(dx, dy);
  if (!Number.isFinite(width) || width < cfg.minShoulderWidth) {
    return { y: null, ok: false, points: [], shoulders: null, width: state.smoothWidth };
  }

  const yMid = 0.5 * (left.y + right.y);
  if (state.smoothWidth === null) {
    state.smoothWidth = width;
    state.yBaseline = yMid;
  } else {
    state.smoothWidth = (1 - cfg.widthEmaAlpha) * state.smoothWidth + cfg.widthEmaAlpha * width;
  }

  // Inversi agar bahu naik (y gambar mengecil) menghasilkan nilai sinyal positif
  const yNorm = (state.yBaseline - yMid) / state.smoothWidth;

  const pLeft = [left.x * frameW, left.y * frameH];
  const pRight = [right.x * frameW, right.y * frameH];

  return {
    y: yNorm,
    ok: true,
    points: [pLeft, pRight],
    shoulders: {
      left: { x: pLeft[0], y: pLeft[1], visibility: visL },
      right: { x: pRight[0], y: pRight[1], visibility: visR },
    },
    width: state.smoothWidth,
  };
}

export class PoseTracker {
  constructor(cfg = {}) {
    this.cfg = { ...POSE_CFG, ...cfg };
    this.landmarker = null;
    this.delegate = null;
    this.lastTimestampMs = -1;
    this.state = {
      smoothWidth: null,
      yBaseline: null,
    };
  }

  async init() {
    if (this.landmarker) return;
    // Pastikan global Module kosong agar vision_bundle tidak mengambil alih Module milik OpenCV.js
    const savedModule = globalThis.Module;
    if (savedModule !== undefined) {
      try { delete globalThis.Module; } catch { globalThis.Module = undefined; }
    }

    try {
      const visionMod = await import(this.cfg.bundlePath);
      const { FilesetResolver, PoseLandmarker } = visionMod;
      const fileset = await FilesetResolver.forVisionTasks(this.cfg.wasmBasePath);

      const baseOpts = {
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: this.cfg.minDetectionConfidence,
        minPosePresenceConfidence: this.cfg.minPresenceConfidence,
        minTrackingConfidence: this.cfg.minTrackingConfidence,
      };

      // Coba GPU lebih dulu, fallback ke CPU bila WebGL tidak tersedia
      try {
        this.landmarker = await PoseLandmarker.createFromOptions(fileset, {
          ...baseOpts,
          baseOptions: { modelAssetPath: this.cfg.modelPath, delegate: 'GPU' },
        });
        this.delegate = 'GPU';
      } catch {
        this.landmarker = await PoseLandmarker.createFromOptions(fileset, {
          ...baseOpts,
          baseOptions: { modelAssetPath: this.cfg.modelPath, delegate: 'CPU' },
        });
        this.delegate = 'CPU';
      }
    } finally {
      if (savedModule !== undefined && globalThis.Module === undefined) {
        globalThis.Module = savedModule;
      }
    }
  }

  reset() {
    this.state.smoothWidth = null;
    this.state.yBaseline = null;
  }

  /**
   * Proses satu frame video pada waktu t (detik).
   * Mengembalikan { y, ok, points, shoulders, width }.
   */
  step(videoEl, t) {
    if (!this.landmarker || !videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return { y: null, ok: false, points: [], shoulders: null, width: null };
    }

    // MediaPipe VIDEO mode mewajibkan timestamp integer ms yang naik monoton
    const rawMs = Math.round(t * 1000);
    const tsMs = rawMs <= this.lastTimestampMs ? this.lastTimestampMs + 1 : rawMs;
    this.lastTimestampMs = tsMs;

    const result = this.landmarker.detectForVideo(videoEl, tsMs);
    const w = videoEl.videoWidth || 1;
    const h = videoEl.videoHeight || 1;
    return extractShoulderSignal(result?.landmarks, this.state, this.cfg, w, h);
  }

  dispose() {
    if (this.landmarker && typeof this.landmarker.close === 'function') {
      this.landmarker.close();
    }
    this.landmarker = null;
  }
}
