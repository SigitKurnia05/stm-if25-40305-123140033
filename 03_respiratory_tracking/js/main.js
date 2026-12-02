// main.js — pengendali utama aplikasi Respiratory Tracking (browser).
// Menggabungkan Metode A (ClassicalTracker), Metode B (PoseTracker),
// SignalPipeline (zero-phase filtfilt + spike clamp), pembanding live tanpa filter,
// penstabil median BPM, pemandu napas opsional, dan ekspor PNG/CSV.

import { ClassicalTracker } from './classical.js';
import { PoseTracker } from './pose.js';
import { SignalPipeline, DEFAULT_CFG } from './signal.js';

const video = document.getElementById('video');
const videoStage = document.getElementById('video-stage');
const videoEmpty = document.getElementById('video-empty');
const emptyTitle = document.getElementById('empty-title');
const emptyDesc = document.getElementById('empty-desc');
const overlay = document.getElementById('overlay');
const octx = overlay.getContext('2d');
const chart = document.getElementById('chart');
const cctx = chart.getContext('2d');

const btnClassical = document.getElementById('btn-classical');
const btnPose = document.getElementById('btn-pose');
const btnStart = document.getElementById('btn-start');
const btnStartLabel = document.getElementById('btn-start-label');
const btnStartIcon = document.getElementById('btn-start-icon');
const btnResetRoi = document.getElementById('btn-reset-roi');
const btnResetSignal = document.getElementById('btn-reset-signal');
const btnExportPng = document.getElementById('btn-export-png');
const btnExportCsv = document.getElementById('btn-export-csv');
const chkShowRaw = document.getElementById('chk-show-raw');
const chkMirror = document.getElementById('chk-mirror');
const legendRaw = document.getElementById('legend-raw');

const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const progressWrap = document.getElementById('progress-wrap');
const progressBar = document.getElementById('progress-bar');
const headerFps = document.getElementById('header-fps');
const hudMode = document.getElementById('hud-mode');
const hudModeText = document.getElementById('hud-mode-text');

const bpmValue = document.getElementById('bpm-value');
const bpmUnit = document.getElementById('bpm-unit');
const bpmNote = document.getElementById('bpm-note');
const qualityBadge = document.getElementById('quality-badge');
const fftBpmEl = document.getElementById('fft-bpm');
const peakBpmEl = document.getElementById('peak-bpm');
const snrValueEl = document.getElementById('snr-value');

const rawBpmValue = document.getElementById('raw-bpm-value');
const rawPeakBpmEl = document.getElementById('raw-peak-bpm');
const motionLabelEl = document.getElementById('motion-label');

// Pemandu napas (toggle On/Off + pilihan target bpm)
const chkPacer = document.getElementById('chk-pacer');
const pacerTargets = document.getElementById('pacer-targets');
const targetBtns = document.querySelectorAll('.target-btn');
const pacerVisual = document.getElementById('pacer-visual');
const pacerBody = document.getElementById('pacer-body');
const pacerHalo = document.getElementById('pacer-halo');
const pacerOrb = document.getElementById('pacer-orb');
const pacerCue = document.getElementById('pacer-cue');
const pacerCountdown = document.getElementById('pacer-countdown');
const pacerTarget = document.getElementById('pacer-target');
const pacerTrack = document.getElementById('pacer-track');
const pacerFill = document.getElementById('pacer-fill');

const CV_TIMEOUT_MS = 30000;
const BPM_HISTORY_LEN = 5;

const reducedMotionQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

function prefersReducedMotion() {
  return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
}

let activeMethod = 'classical'; // 'classical' | 'pose'
let classicalTracker = null;
let poseTracker = null;
let pipe = new SignalPipeline();

let cvReady = false;
let poseReady = false;
let running = false;
let stream = null;
let captureCanvas = null;
let captureCtx = null;
let frameMat = null;
let rafId = null;

let defaultRoi = null;
let roi = null;
let dragStart = null;
let dragCurrent = null;

let lastProcessTime = 0;
let lastBpmUiTime = 0;
let lastResult = null;
let fpsSamples = [];
let lastFrameTime = 0;
let bpmHistory = [];
let lastStableBpm = null;

let selectedPacerBpm = 15;
let pacerBpm = 0;
let pacerStart = 0;
let pacerRafId = null;
let lastPacerInhale = null;
let lastPacerCountdown = '';

// State visual grafik (hanya presentasi; tidak mengubah data/perhitungan sinyal)
let chartHasData = false;
let chartRevealStart = 0;
let rawLayerAlpha = chkShowRaw && chkShowRaw.checked ? 1 : 0;
let rawLayerTarget = rawLayerAlpha;
let displayScaleProc = 0;
let displayScaleRaw = 0;
let peakAppearTimes = new Map();
let chartNeedsAnim = false;
let chartAnimRafId = null;
let lastChartRenderMs = 0;

function medianOf(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function easeOutMotion(t) {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function triggerAnimClass(el, className) {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
}

function setTextSmooth(el, nextText) {
  if (!el || el.textContent === nextText) return;
  el.textContent = nextText;
  triggerAnimClass(el, 'text-fade');
}

function setNumericSmooth(el, nextText) {
  if (!el) return;
  const changed = el.textContent !== nextText;
  el.textContent = nextText;
  if (changed && nextText !== '—') {
    triggerAnimClass(el, 'value-updated');
  }
}

function setStatus(text, state = 'warn') {
  setTextSmooth(statusText, text);
  statusDot.classList.remove('ok', 'err');
  if (state === 'ok') statusDot.classList.add('ok');
  else if (state === 'err') statusDot.classList.add('err');
}

function setHud(text, state = 'idle') {
  setTextSmooth(hudModeText, text);
  hudMode.dataset.state = state;
}

function setQualityBadge(text, kind = '') {
  if (qualityBadge.textContent !== text) {
    qualityBadge.textContent = text;
  }
  qualityBadge.classList.remove('ok', 'warn', 'err');
  if (kind) qualityBadge.classList.add(kind);
}

function setStartButton(mode) {
  if (mode === 'stop') {
    btnStartLabel.textContent = 'Hentikan Kamera';
    btnStartIcon.innerHTML = '<rect x="6" y="6" width="12" height="12" rx="2" />';
    btnStartIcon.classList.remove('is-spinning');
    btnStart.classList.remove('is-requesting');
    btnStart.classList.add('stop');
    btnStart.disabled = false;
  } else if (mode === 'requesting') {
    btnStartLabel.textContent = 'Meminta Izin Kamera…';
    btnStartIcon.innerHTML = '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="34 20" />';
    btnStartIcon.classList.add('is-spinning');
    btnStart.classList.remove('stop');
    btnStart.classList.add('is-requesting');
    btnStart.disabled = true;
  } else {
    btnStartLabel.textContent = 'Mulai Kamera';
    btnStartIcon.innerHTML = '<polygon points="7 5 19 12 7 19 7 5" />';
    btnStartIcon.classList.remove('is-spinning');
    btnStart.classList.remove('stop', 'is-requesting');
    btnStart.disabled = !(cvReady || poseReady);
  }
}

function loadOpenCvScript() {
  return new Promise((resolve, reject) => {
    if (typeof cv !== 'undefined' && typeof cv.Mat === 'function') {
      resolve();
      return;
    }
    const existing = document.querySelector('script[data-opencv]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'vendor/opencv.js';
      s.async = true;
      s.dataset.opencv = '1';
      s.onerror = () => reject(new Error('Gagal mengunduh vendor/opencv.js'));
      document.head.appendChild(s);
    }

    const t0 = Date.now();
    function tick() {
      if (typeof cv !== 'undefined' && cv.Mat && typeof cv.Mat === 'function') {
        // Bersihkan global window.Module setelah cv siap agar tidak bentrok dengan WASM lain.
        // PENTING: jangan resolve(cv)! Objek cv Emscripten punya .then -> infinite microtask loop.
        try { delete window.Module; } catch { window.Module = undefined; }
        resolve();
        return;
      }
      if (Date.now() - t0 > CV_TIMEOUT_MS) {
        reject(new Error('OpenCV.js gagal dimuat dalam 30 detik.'));
        return;
      }
      setTimeout(tick, 80);
    }
    tick();
  });
}

async function boot() {
  // Muat SECARA BERURUTAN: MediaPipe Pose dulu, lalu OpenCV.js.
  // Kedua library berbasis Emscripten; jika dimuat bersamaan, opencv.js membuat global
  // window.Module yang tanpa sengaja diambil alih oleh MediaPipe ModuleFactory -> hang.
  const errors = [];

  setStatus('Memuat MediaPipe Pose (1/2)…', 'warn');
  try {
    poseTracker = new PoseTracker();
    await poseTracker.init();
    poseReady = true;
  } catch (err) {
    console.error('[boot:pose]', err);
    errors.push(`MediaPipe: ${err?.message || err}`);
  }

  setStatus('Memuat OpenCV.js (2/2)…', 'warn');
  try {
    await loadOpenCvScript();
    classicalTracker = new ClassicalTracker();
    cvReady = true;
  } catch (err) {
    console.error('[boot:opencv]', err);
    errors.push(`OpenCV: ${err?.message || err}`);
  }

  if (cvReady && poseReady) {
    setStatus('Siap. Klik "Mulai Kamera" untuk memulai pelacakan.', 'ok');
    setStartButton('start');
  } else if (cvReady || poseReady) {
    if (!cvReady && activeMethod === 'classical') {
      switchMethod('pose', true);
    }
    setStatus(`Sebagian modul gagal dimuat: ${errors.join(' | ')}`, 'err');
    setStartButton('start');
  } else {
    setStatus(`Gagal memuat mesin pelacakan: ${errors.join(' | ')}`, 'err');
    setQualityBadge('Error Modul', 'err');
    btnStart.disabled = true;
  }

  updateMethodUi();
  drawChart(null, { instant: true });
}

function computeDefaultRoi(w, h) {
  return {
    x: Math.round(w * 0.16),
    y: Math.round(h * 0.62),
    w: Math.round(w * 0.68),
    h: Math.round(h * 0.32),
  };
}

function isMirrored() {
  return Boolean(chkMirror && chkMirror.checked);
}

function applyMirrorUi() {
  video.classList.toggle('mirrored', isMirrored());
}

function updateMethodUi(preserveHud = false) {
  const isClassical = activeMethod === 'classical';
  btnClassical.classList.toggle('active', isClassical);
  btnPose.classList.toggle('active', !isClassical);
  btnClassical.setAttribute('aria-pressed', String(isClassical));
  btnPose.setAttribute('aria-pressed', String(!isClassical));
  overlay.classList.toggle('pose-mode', !isClassical);
  btnResetRoi.classList.toggle('hidden', !isClassical);
  btnResetRoi.disabled = !running || !isClassical;
  btnResetSignal.disabled = !running;

  if (!preserveHud) {
    if (running) {
      setHud(isClassical ? 'Tracking Aktif · Metode A' : 'Tracking Aktif · Metode B', 'active');
    } else {
      setHud('Standby', 'idle');
    }
  }
}

function resetChartVisualState() {
  if (chartAnimRafId !== null) {
    cancelAnimationFrame(chartAnimRafId);
    chartAnimRafId = null;
  }
  chartHasData = false;
  chartRevealStart = 0;
  displayScaleProc = 0;
  displayScaleRaw = 0;
  peakAppearTimes.clear();
  chartNeedsAnim = false;
  lastChartRenderMs = 0;
}

function resetMeasurement() {
  pipe.reset();
  lastResult = null;
  lastProcessTime = 0;
  lastBpmUiTime = 0;
  bpmHistory = [];
  lastStableBpm = null;
  resetChartVisualState();
  if (classicalTracker) classicalTracker.reset();
  if (poseTracker) poseTracker.reset();

  bpmValue.textContent = '—';
  bpmValue.classList.remove('live', 'held', 'value-updated');
  bpmUnit.textContent = 'napas / menit';
  setTextSmooth(
    bpmNote,
    running
      ? 'Mengumpulkan minimal 15 detik siklus napas…'
      : 'Aktifkan kamera untuk mulai mengukur'
  );
  fftBpmEl.textContent = '—';
  peakBpmEl.textContent = '—';
  snrValueEl.textContent = '—';
  rawBpmValue.textContent = '—';
  rawBpmValue.classList.remove('has-value', 'value-updated');
  rawPeakBpmEl.textContent = '—';
  motionLabelEl.innerHTML = 'Gerak <strong class="mono">—</strong>';
  setQualityBadge(running ? 'Mengumpulkan' : 'Menunggu', running ? 'warn' : '');

  btnExportPng.disabled = true;
  btnExportCsv.disabled = true;
  if (progressBar) progressBar.style.width = '0%';
  if (progressWrap) progressWrap.hidden = !running;
  drawChart(null, { instant: true });
}

function switchMethod(method, force = false) {
  if (!force && method === activeMethod) return;
  if (method === 'classical' && !cvReady) {
    setStatus('Metode A tidak tersedia karena OpenCV.js gagal dimuat.', 'err');
    return;
  }
  if (method === 'pose' && !poseReady) {
    setStatus('Metode B tidak tersedia karena MediaPipe gagal dimuat.', 'err');
    return;
  }

  activeMethod = method;
  resetMeasurement();
  updateMethodUi();

  if (running) {
    const label = activeMethod === 'classical'
      ? 'Berpindah ke Metode A (Klasik) — mengumpulkan data 15 detik…'
      : 'Berpindah ke Metode B (Pose) — mengumpulkan data 15 detik…';
    setStatus(label, 'warn');
  } else if (!force) {
    const label = activeMethod === 'classical'
      ? 'Metode A (LK Optical Flow) dipilih — klik "Mulai Kamera" untuk memulai.'
      : 'Metode B (MediaPipe Pose #11 & #12) dipilih — klik "Mulai Kamera" untuk memulai.';
    setStatus(label, 'ok');
  }
}

function syncVideoBuffers(w, h, resetRoi = false) {
  video.width = w;
  video.height = h;
  overlay.width = w;
  overlay.height = h;
  // Sesuaikan aspect-ratio container kamera persis mengikuti rasio stream aktual (16:9 / 4:3)
  // agar video tampil full-width tanpa ruang kosong di sisi kiri/kanan dan tanpa distorsi.
  if (w > 0 && h > 0) {
    videoStage.style.aspectRatio = `${w} / ${h}`;
  }

  if (!captureCanvas) {
    captureCanvas = document.createElement('canvas');
    captureCtx = captureCanvas.getContext('2d', { willReadFrequently: true });
  }
  captureCanvas.width = w;
  captureCanvas.height = h;

  if (cvReady) {
    if (frameMat) frameMat.delete();
    frameMat = new cv.Mat(h, w, cv.CV_8UC4);
  }

  if (resetRoi || !defaultRoi) {
    defaultRoi = computeDefaultRoi(w, h);
    roi = { ...defaultRoi };
    if (classicalTracker) classicalTracker.setRoi(roi.x, roi.y, roi.w, roi.h);
  }
}

function waitForVideoMetadata(videoEl) {
  if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onMeta = () => {
      videoEl.removeEventListener('loadedmetadata', onMeta);
      resolve();
    };
    videoEl.addEventListener('loadedmetadata', onMeta);
  });
}

function describeCameraError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      title: 'Izin kamera ditolak',
      desc: 'Klik ikon kamera atau gembok di address bar browser, ubah izin menjadi Izinkan, lalu klik Mulai Kamera kembali.',
      status: 'Izin kamera ditolak — aktifkan izin kamera di pengaturan browser lalu coba lagi.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'Perangkat kamera tidak ditemukan',
      desc: 'Pastikan webcam terpasang dan aktif di perangkat Anda, lalu klik Mulai Kamera untuk mencoba lagi.',
      status: 'Webcam tidak terdeteksi — periksa sambungan kamera lalu coba lagi.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      title: 'Kamera sedang dipakai aplikasi lain',
      desc: 'Tutup aplikasi lain yang menggunakan webcam (mis. Zoom, Meet, OBS), lalu klik Mulai Kamera kembali.',
      status: 'Kamera sedang digunakan aplikasi lain — tutup aplikasi tersebut lalu coba lagi.',
    };
  }
  return {
    title: 'Akses kamera tidak tersedia',
    desc: 'Pastikan izin kamera diaktifkan di browser, halaman memakai HTTPS/localhost, dan kamera tidak dipakai aplikasi lain.',
    status: `Kamera gagal dibuka: ${err?.message || 'akses tidak tersedia'}`,
  };
}

async function startCamera() {
  try {
    videoStage.classList.remove('has-error');
    videoEmpty.dataset.state = 'requesting';
    videoEmpty.classList.remove('is-hidden');
    videoEmpty.setAttribute('aria-hidden', 'false');
    setStartButton('requesting');
    setStatus('Meminta izin kamera dari browser…', 'warn');
    setHud('Meminta Izin Kamera…', 'warn');
    emptyTitle.textContent = 'Meminta izin kamera…';
    emptyDesc.textContent = 'Pilih Izinkan (Allow) pada dialog browser agar webcam dapat digunakan.';

    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
        aspectRatio: { ideal: 16 / 9 },
      },
      audio: false,
    });
    video.srcObject = stream;
    await waitForVideoMetadata(video);
    await video.play();

    const w = video.videoWidth || 1280;
    const h = video.videoHeight || 720;
    syncVideoBuffers(w, h, true);

    running = true;
    fpsSamples = [];
    lastFrameTime = 0;
    videoEmpty.dataset.state = 'idle';
    videoEmpty.classList.add('is-hidden');
    videoEmpty.setAttribute('aria-hidden', 'true');
    videoStage.classList.add('is-live');

    resetMeasurement();
    updateMethodUi();
    setStartButton('stop');
    setStatus('Kamera aktif — tetap bernapas tenang (estimasi awal dalam 15 detik).', 'ok');

    rafId = requestAnimationFrame(loop);
  } catch (err) {
    console.error('[startCamera]', err);
    const info = describeCameraError(err);
    videoEmpty.dataset.state = 'error';
    videoStage.classList.add('has-error');
    emptyTitle.textContent = info.title;
    emptyDesc.textContent = info.desc;
    setHud('Kamera Error', 'err');
    setQualityBadge('Kamera Error', 'err');
    setTextSmooth(bpmNote, 'Periksa izin atau perangkat kamera');
    setStatus(info.status, 'err');
    stopCamera(true);
  }
}

function stopCamera(keepError = false) {
  running = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (chartAnimRafId !== null) {
    cancelAnimationFrame(chartAnimRafId);
    chartAnimRafId = null;
  }
  if (stream) {
    for (const tr of stream.getTracks()) tr.stop();
    stream = null;
  }
  video.srcObject = null;
  if (frameMat) {
    frameMat.delete();
    frameMat = null;
  }
  captureCanvas = null;
  captureCtx = null;

  octx.clearRect(0, 0, overlay.width, overlay.height);
  videoEmpty.classList.remove('is-hidden');
  videoEmpty.setAttribute('aria-hidden', 'false');
  videoStage.classList.remove('is-live');
  videoStage.style.aspectRatio = '';
  if (!keepError) {
    videoEmpty.dataset.state = 'idle';
    videoStage.classList.remove('has-error');
    emptyTitle.textContent = 'Kamera belum aktif';
    emptyDesc.innerHTML = 'Klik <strong>Mulai Kamera</strong> untuk melacak gerak bahu secara langsung di browser.';
    if (lastStableBpm === null) {
      setQualityBadge('Menunggu', '');
      setTextSmooth(bpmNote, 'Aktifkan kamera untuk mulai mengukur');
    }
  }

  setStartButton('start');
  headerFps.textContent = 'FPS: —';
  if (progressWrap) progressWrap.hidden = true;
  updateMethodUi(keepError);

  if (!keepError && (cvReady || poseReady)) {
    setStatus('Kamera dihentikan. Klik "Mulai Kamera" untuk mengulang.', 'ok');
  }
}

function loop() {
  if (!running) return;
  const now = performance.now() / 1000;

  if (lastFrameTime > 0) {
    const dt = now - lastFrameTime;
    if (dt > 0) {
      fpsSamples.push(1 / dt);
      if (fpsSamples.length > 20) fpsSamples.shift();
    }
  }
  lastFrameTime = now;

  try {
    let trackRes = { y: null, ok: false, points: [] };

    if (activeMethod === 'classical' && classicalTracker && video.readyState >= 2) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw > 0 && vh > 0) {
        if (!frameMat || !captureCanvas || frameMat.cols !== vw || frameMat.rows !== vh) {
          syncVideoBuffers(vw, vh, true);
        }
        captureCtx.drawImage(video, 0, 0, vw, vh);
        const imgData = captureCtx.getImageData(0, 0, vw, vh);
        frameMat.data.set(imgData.data);

        const r = classicalTracker.step(frameMat, now);
        // Balik tanda agar bahu naik (tarik napas) = sinyal positif
        trackRes = { ...r, y: r.y !== null ? -r.y : null };
      }
    } else if (activeMethod === 'pose' && poseTracker) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw > 0 && vh > 0 && (overlay.width !== vw || overlay.height !== vh)) {
        overlay.width = vw;
        overlay.height = vh;
        videoStage.style.aspectRatio = `${vw} / ${vh}`;
      }
      trackRes = poseTracker.step(video, now);
    }

    if (trackRes.ok && trackRes.y !== null && Number.isFinite(trackRes.y)) {
      pipe.addSample(now, trackRes.y);
    }

    drawOverlay(trackRes);

    // Proses sinyal & update grafik tiap ~0.15s agar halus dan ringan
    if (now - lastProcessTime >= 0.15) {
      lastProcessTime = now;
      lastResult = pipe.process();
      drawChart(lastResult);
      const hasData = Boolean(lastResult && lastResult.stages && lastResult.stages.window.length >= 20);
      btnExportPng.disabled = !hasData;
      btnExportCsv.disabled = !hasData;
    } else if (chartNeedsAnim) {
      drawChart(lastResult);
    }

    // Update angka BPM & status tiap ~0.8s agar mudah dibaca
    if (now - lastBpmUiTime >= 0.8) {
      lastBpmUiTime = now;
      updateMetricsUi(trackRes);
    }
  } catch (err) {
    console.error('[loop]', err);
    setHud('Error Tracking', 'err');
    setQualityBadge('Error Tracking', 'err');
    setStatus(`Kesalahan pemrosesan: ${err.message}`, 'err');
  }

  rafId = requestAnimationFrame(loop);
}

function updateMetricsUi(trackRes) {
  if (fpsSamples.length > 0) {
    const avgFps = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;
    headerFps.textContent = `FPS: ${avgFps.toFixed(0)}`;
  }

  const dur = pipe.duration;
  const avail = pipe.availability;
  const minReady = DEFAULT_CFG.warmupSec + DEFAULT_CFG.minWindowSec;
  const fullReady = DEFAULT_CFG.warmupSec + DEFAULT_CFG.windowSec;

  if (!trackRes.ok) {
    const hudText = activeMethod === 'pose' ? 'Bahu Tidak Terdeteksi' : 'Fitur ROI Minim';
    const msg = activeMethod === 'pose'
      ? 'Bahu belum terdeteksi — pastikan kedua bahu masuk penuh ke frame.'
      : 'Titik fitur ROI minim — seret kotak ke tepi bahu yang kontras.';
    setHud(hudText, 'warn');
    setStatus(msg, 'warn');
  } else {
    setHud(activeMethod === 'classical' ? 'Tracking Aktif · Metode A' : 'Tracking Aktif · Metode B', 'active');
  }

  // Jangan tampilkan angka palsu sebelum cukup siklus napas (15 detik)
  if (avail === 0) {
    const remain = Math.max(1, Math.ceil(minReady - dur));
    bpmValue.textContent = '—';
    bpmValue.classList.remove('live', 'held', 'value-updated');
    bpmUnit.textContent = 'napas / menit';
    setTextSmooth(bpmNote, `Mengumpulkan data · sisa ±${remain} detik`);
    fftBpmEl.textContent = '—';
    peakBpmEl.textContent = '—';
    snrValueEl.textContent = '—';
    rawBpmValue.textContent = '—';
    rawBpmValue.classList.remove('has-value', 'value-updated');
    rawPeakBpmEl.textContent = '—';
    motionLabelEl.innerHTML = 'Gerak <strong class="mono">—</strong>';
    setQualityBadge(`Mengumpulkan (${Math.floor(dur)}/${minReady}s)`, 'warn');

    if (progressWrap && progressBar) {
      progressWrap.hidden = false;
      progressBar.style.width = `${Math.min(100, (dur / minReady) * 100).toFixed(1)}%`;
    }
    if (trackRes.ok) {
      setStatus(`Mengumpulkan siklus napas (${Math.floor(dur)}s / ${minReady}s) — tetap tenang…`, 'warn');
    }
    return;
  }

  if (progressWrap && progressBar) {
    if (avail === 1) {
      progressWrap.hidden = false;
      progressBar.style.width = `${Math.min(100, (dur / fullReady) * 100).toFixed(1)}%`;
    } else {
      progressWrap.hidden = true;
    }
  }

  if (!lastResult || !lastResult.bpm) return;
  const { fftBpm, peakBpm, quality, peakToMedian, motionRatio, motionDetected } = lastResult.bpm;
  const rawBpm = lastResult.rawBpm;

  fftBpmEl.textContent = `${fftBpm.toFixed(1)}`;
  peakBpmEl.textContent = peakBpm !== null ? `${peakBpm.toFixed(1)}` : '—';
  snrValueEl.textContent = `${peakToMedian.toFixed(1)}×`;

  if (rawBpm) {
    setNumericSmooth(rawBpmValue, rawBpm.fftBpm.toFixed(1));
    rawBpmValue.classList.add('has-value');
    rawPeakBpmEl.textContent = rawBpm.peakBpm !== null ? `${rawBpm.peakBpm.toFixed(1)}` : '—';
  }
  const motionPct = (motionRatio * 100).toFixed(0);
  motionLabelEl.innerHTML = motionDetected
    ? `Gerak <strong class="mono">tinggi (${motionPct}%)</strong>`
    : `Gerak <strong class="mono">rendah (${motionPct}%)</strong>`;

  const isReliable = quality === 'ok' && !motionDetected && trackRes.ok;

  if (isReliable) {
    const candidate = (peakBpm !== null && Math.abs(peakBpm - fftBpm) <= 3.0)
      ? 0.5 * (fftBpm + peakBpm)
      : fftBpm;
    bpmHistory.push(candidate);
    if (bpmHistory.length > BPM_HISTORY_LEN) bpmHistory.shift();
    lastStableBpm = medianOf(bpmHistory);

    setNumericSmooth(bpmValue, lastStableBpm.toFixed(1));
    bpmValue.classList.add('live');
    bpmValue.classList.remove('held');
    bpmUnit.textContent = 'napas / menit';

    if (avail === 1) {
      setTextSmooth(bpmNote, `Estimasi awal (${Math.floor(dur)}s / ${fullReady}s)`);
      setQualityBadge('Estimasi Awal', 'warn');
      setStatus(`Estimasi awal tersedia (${Math.floor(dur)}s / ${fullReady}s) · sinyal baik.`, 'ok');
    } else {
      setTextSmooth(bpmNote, `Jendela 30 detik · ${activeMethod === 'classical' ? 'Metode A (Klasik)' : 'Metode B (Pose)'}`);
      setQualityBadge('Stabil', 'ok');
      setStatus(`Pelacakan stabil (${activeMethod === 'classical' ? 'Metode A · Klasik' : 'Metode B · Pose'}).`, 'ok');
    }
  } else {
    if (lastStableBpm !== null) {
      setNumericSmooth(bpmValue, lastStableBpm.toFixed(1));
      bpmValue.classList.remove('live');
      bpmValue.classList.add('held');
      bpmUnit.textContent = 'napas / menit';
      setTextSmooth(
        bpmNote,
        motionDetected
          ? 'Angka ditahan sementara (gerakan tubuh terdeteksi)'
          : 'Angka ditahan sementara (sinyal lemah)'
      );
    } else {
      bpmValue.textContent = '—';
      bpmValue.classList.remove('live', 'held', 'value-updated');
      bpmUnit.textContent = 'napas / menit';
      setTextSmooth(bpmNote, 'Menunggu sinyal napas yang stabil');
    }

    if (motionDetected) {
      setQualityBadge('Gerak Terdeteksi', 'warn');
      if (trackRes.ok) {
        setHud('Peringatan · Gerak Tinggi', 'warn');
        setStatus('Gerakan tubuh terdeteksi — menahan angka sampai stabil.', 'warn');
      }
    } else {
      setQualityBadge('Sinyal Lemah', 'warn');
      if (trackRes.ok) {
        setHud('Peringatan · Sinyal Lemah', 'warn');
        setStatus('Sinyal napas lemah — duduk lebih tenang dan bernapas teratur.', 'warn');
      }
    }
  }
}

function drawRoundedTag(ctx, text, x, y, scale = 1) {
  ctx.save();
  const fontSize = Math.round(12 * scale);
  ctx.font = `600 ${fontSize}px "Inter", "Segoe UI", sans-serif`;
  const tw = ctx.measureText(text).width;
  const padX = Math.round(7 * scale);
  const w = tw + padX * 2;
  const h = Math.round(21 * scale);
  const margin = Math.round(6 * scale);
  const rx = Math.max(margin, Math.min(x, overlay.width - w - margin));
  const ry = Math.max(margin, y);

  ctx.fillStyle = 'rgba(230, 247, 249, 0.94)';
  ctx.strokeStyle = '#16B6C5';
  ctx.lineWidth = Math.max(1, scale);
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, Math.round(6 * scale));
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#0C7C87';
  ctx.fillText(text, rx + padX, ry + Math.round(14.5 * scale));
  ctx.restore();
}

function drawOverlay(trackRes) {
  const w = overlay.width;
  const h = overlay.height;
  // Skala ketebalan visual mengikuti resolusi stream (640 -> 1x, 1280 -> 2x) tanpa mengubah koordinat
  const s = Math.max(1, w / 640);
  const mirror = isMirrored();
  const mx = (x) => (mirror ? w - x : x);
  octx.clearRect(0, 0, w, h);

  if (activeMethod === 'classical') {
    const box = dragStart && dragCurrent
      ? normalizeRect(dragStart, dragCurrent)
      : roi;
    if (box) {
      const dx = mirror ? w - (box.x + box.w) : box.x;
      octx.save();
      octx.strokeStyle = dragStart ? '#D9952D' : '#16B6C5';
      octx.lineWidth = 2 * s;
      if (dragStart) octx.setLineDash([6 * s, 4 * s]);
      octx.strokeRect(dx, box.y, box.w, box.h);
      octx.fillStyle = dragStart ? 'rgba(217, 149, 45, 0.10)' : 'rgba(22, 182, 197, 0.08)';
      octx.fillRect(dx, box.y, box.w, box.h);
      octx.restore();

      drawRoundedTag(octx, 'ROI Bahu · seret untuk ubah', dx, box.y - Math.round(26 * s), s);
    }

    for (const [px, py] of trackRes.points || []) {
      const x = mx(px);
      octx.fillStyle = '#16B6C5';
      octx.beginPath();
      octx.arc(x, py, 3.2 * s, 0, Math.PI * 2);
      octx.fill();
      octx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      octx.lineWidth = 1 * s;
      octx.stroke();
    }
  } else if (activeMethod === 'pose') {
    if (trackRes.shoulders) {
      const left = { ...trackRes.shoulders.left, x: mx(trackRes.shoulders.left.x) };
      const right = { ...trackRes.shoulders.right, x: mx(trackRes.shoulders.right.x) };
      const midX = 0.5 * (left.x + right.x);
      const midY = 0.5 * (left.y + right.y);

      octx.save();
      octx.strokeStyle = '#16B6C5';
      octx.lineWidth = 2.4 * s;
      octx.setLineDash([6 * s, 5 * s]);
      octx.beginPath();
      octx.moveTo(left.x, left.y);
      octx.lineTo(right.x, right.y);
      octx.stroke();
      octx.setLineDash([]);

      for (const [pt, label] of [[left, '11'], [right, '12']]) {
        octx.fillStyle = '#16B6C5';
        octx.beginPath();
        octx.arc(pt.x, pt.y, 6.5 * s, 0, Math.PI * 2);
        octx.fill();
        octx.strokeStyle = '#FFFFFF';
        octx.lineWidth = 2.2 * s;
        octx.stroke();

        drawRoundedTag(octx, label, pt.x - Math.round(14 * s), pt.y - Math.round(31 * s), s);
      }

      octx.fillStyle = '#169B71';
      octx.beginPath();
      octx.arc(midX, midY, 4.2 * s, 0, Math.PI * 2);
      octx.fill();
      octx.strokeStyle = '#FFFFFF';
      octx.lineWidth = 1.5 * s;
      octx.stroke();
      octx.restore();
    } else {
      drawRoundedTag(octx, 'Bahu #11 & #12 tidak terdeteksi', Math.round(14 * s), Math.round(h * 0.80), s);
    }
  }
}

function scheduleChartTransition() {
  if (running || chartAnimRafId !== null || !chartNeedsAnim) return;
  function step() {
    chartAnimRafId = null;
    if (running) return;
    drawChart(lastResult);
    if (chartNeedsAnim) {
      chartAnimRafId = requestAnimationFrame(step);
    }
  }
  chartAnimRafId = requestAnimationFrame(step);
}

function drawChart(result, opts = {}) {
  const instant = Boolean(opts.instant) || prefersReducedMotion();
  const nowMs = performance.now();
  const dtMs = lastChartRenderMs > 0 ? Math.min(80, Math.max(0, nowMs - lastChartRenderMs)) : 16;
  lastChartRenderMs = nowMs;

  const dpr = window.devicePixelRatio || 1;
  const cssW = chart.clientWidth || 540;
  const cssH = chart.clientHeight || 320;
  if (chart.width !== Math.round(cssW * dpr) || chart.height !== Math.round(cssH * dpr)) {
    chart.width = Math.round(cssW * dpr);
    chart.height = Math.round(cssH * dpr);
  }

  cctx.save();
  cctx.scale(dpr, dpr);

  const w = cssW;
  const h = cssH;
  const padL = 40, padR = 16, padT = 18, padB = 30;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const midY = padT + ph / 2;

  // Latar putih bersih clinical
  cctx.fillStyle = '#FFFFFF';
  cctx.fillRect(0, 0, w, h);

  // Grid horizontal tipis & label sumbu y normalisasi
  const yLabels = ['+1.0', '0.0', '-1.0'];
  for (let i = 0; i <= 4; i++) {
    const gy = padT + (ph * i) / 4;
    cctx.strokeStyle = i === 2 ? '#D9E2EC' : '#EDF2F7';
    cctx.lineWidth = 1;
    cctx.beginPath();
    cctx.moveTo(padL, gy);
    cctx.lineTo(padL + pw, gy);
    cctx.stroke();
  }

  // Garis sumbu kiri & bawah
  cctx.strokeStyle = '#C7D3E0';
  cctx.lineWidth = 1.2;
  cctx.beginPath();
  cctx.moveTo(padL, padT);
  cctx.lineTo(padL, padT + ph);
  cctx.lineTo(padL + pw, padT + ph);
  cctx.stroke();

  cctx.fillStyle = '#5E6F82';
  cctx.font = '500 12px "IBM Plex Mono", monospace';
  cctx.textAlign = 'right';
  cctx.fillText(yLabels[0], padL - 8, padT + 4);
  cctx.fillText(yLabels[1], padL - 8, midY + 4);
  cctx.fillText(yLabels[2], padL - 8, padT + ph + 3);

  cctx.textAlign = 'left';
  cctx.fillText('30s', padL, h - 8);
  cctx.textAlign = 'center';
  cctx.fillText('15s', padL + pw * 0.5, h - 8);
  cctx.textAlign = 'right';
  cctx.fillText('0s', padL + pw, h - 8);

  if (!result || !result.stages || result.stages.window.length < 2) {
    chartNeedsAnim = false;
    cctx.fillStyle = '#5E6F82';
    cctx.font = '400 13px "Inter", "Segoe UI", sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('Sinyal respirasi akan tampil setelah kamera aktif.', padL + pw / 2, midY + 4);
    cctx.restore();
    return;
  }

  // Transisi awal saat grafik pertama kali menerima data aktual
  if (!chartHasData) {
    chartHasData = true;
    chartRevealStart = nowMs;
  }
  const revealT = instant ? 1 : Math.min(1, (nowMs - chartRevealStart) / 240);
  const revealAlpha = easeOutMotion(revealT);

  // Transisi halus tampil/sembunyikan sinyal sebelum filter
  rawLayerTarget = chkShowRaw.checked ? 1 : 0;
  if (instant) {
    rawLayerAlpha = rawLayerTarget;
  } else if (Math.abs(rawLayerAlpha - rawLayerTarget) > 0.005) {
    const step = dtMs / 190;
    rawLayerAlpha += rawLayerTarget > rawLayerAlpha
      ? Math.min(step, rawLayerTarget - rawLayerAlpha)
      : -Math.min(step, rawLayerAlpha - rawLayerTarget);
  } else {
    rawLayerAlpha = rawLayerTarget;
  }

  const proc = result.stages.window;
  const tWindow = result.stages.tWindow;
  const rawDet = result.stages.rawDetrendedWindow || result.stages.detrended;
  const winLen = DEFAULT_CFG.windowSec * DEFAULT_CFG.fsTarget;

  let maxProc = 0;
  for (let i = 0; i < proc.length; i++) maxProc = Math.max(maxProc, Math.abs(proc[i]));
  const targetScaleProc = maxProc > 1e-6 ? maxProc * 1.18 : 1;

  // Redam lompatan skala vertikal visual secara halus tanpa mengubah data sinyal
  if (instant || displayScaleProc <= 0) {
    displayScaleProc = targetScaleProc;
  } else {
    const k = 1 - Math.exp(-dtMs / 140);
    displayScaleProc += (targetScaleProc - displayScaleProc) * k;
  }
  const scaleProc = displayScaleProc;

  let scaleStillMoving = !instant && Math.abs(displayScaleProc - targetScaleProc) / targetScaleProc > 0.015;

  if (rawLayerAlpha > 0.005 && rawDet && rawDet.length >= 2) {
    let maxRaw = 0;
    for (let i = 0; i < rawDet.length; i++) maxRaw = Math.max(maxRaw, Math.abs(rawDet[i]));
    const targetScaleRaw = Math.max(targetScaleProc, maxRaw * 1.15);
    if (instant || displayScaleRaw <= 0) {
      displayScaleRaw = targetScaleRaw;
    } else {
      const k = 1 - Math.exp(-dtMs / 140);
      displayScaleRaw += (targetScaleRaw - displayScaleRaw) * k;
    }
    if (!instant && Math.abs(displayScaleRaw - targetScaleRaw) / targetScaleRaw > 0.015) {
      scaleStillMoving = true;
    }
    plotSeries(rawDet, padL, padT, pw, ph, '#E9A23B', 1.45, [4, 4], displayScaleRaw, winLen, false, revealAlpha * rawLayerAlpha);
  }

  // Sinyal setelah filter (cyan clinical)
  plotSeries(proc, padL, padT, pw, ph, '#16B6C5', 2.2, [], scaleProc, winLen, true, revealAlpha);

  // Penanda puncak napas terdeteksi (muncul halus ketika peak baru terdeteksi)
  const peaks = result.bpm?.peakIndices || [];
  const halfH = ph * 0.44;
  const denom = Math.max(1, winLen - 1);
  let peaksAnimating = false;

  // Bersihkan catatan puncak lama di luar jendela 30 detik
  if (tWindow && tWindow.length > 0 && peakAppearTimes.size > 40) {
    const minKey = Math.floor((tWindow[0] - 2) * 2);
    for (const key of peakAppearTimes.keys()) {
      if (key < minKey) peakAppearTimes.delete(key);
    }
  }

  for (const idx of peaks) {
    if (idx < 0 || idx >= proc.length) continue;
    const ageSlots = proc.length - 1 - idx;
    const px = padL + pw - (ageSlots / denom) * pw;
    const clampedVal = Math.max(-1.05, Math.min(1.05, proc[idx] / scaleProc));
    const py = midY - clampedVal * halfH;

    const peakTime = tWindow && tWindow[idx] !== undefined ? tWindow[idx] : idx * DEFAULT_CFG.binSec;
    const bucketKey = Math.round(peakTime * 2);
    if (!peakAppearTimes.has(bucketKey)) {
      peakAppearTimes.set(bucketKey, nowMs);
    }
    const pAge = instant ? 1 : Math.min(1, (nowMs - peakAppearTimes.get(bucketKey)) / 220);
    if (pAge < 1) peaksAnimating = true;
    const pEase = easeOutMotion(pAge);
    const radius = 3.8 * (0.55 + 0.45 * pEase);

    cctx.save();
    cctx.globalAlpha = revealAlpha * pEase;
    cctx.fillStyle = '#169B71';
    cctx.beginPath();
    cctx.arc(px, py, radius, 0, Math.PI * 2);
    cctx.fill();
    cctx.strokeStyle = '#FFFFFF';
    cctx.lineWidth = 1.6;
    cctx.stroke();
    cctx.restore();
  }

  // Indikator tipis placeholder yang memudar cepat saat grafik baru muncul
  if (revealT < 1) {
    cctx.save();
    cctx.globalAlpha = 1 - revealAlpha;
    cctx.fillStyle = '#5E6F82';
    cctx.font = '400 13px "Inter", "Segoe UI", sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('Sinyal respirasi akan tampil setelah kamera aktif.', padL + pw / 2, midY + 4);
    cctx.restore();
  }

  chartNeedsAnim = !instant && (
    revealT < 1
    || Math.abs(rawLayerAlpha - rawLayerTarget) > 0.005
    || peaksAnimating
    || scaleStillMoving
  );

  cctx.restore();
}

function plotSeries(arr, x0, y0, pw, ph, color, lineWidth, dash = [], scaleMax = 1, totalSlots = arr.length, fillArea = false, alpha = 1) {
  const midY = y0 + ph / 2;
  const halfH = ph * 0.44;
  const denom = Math.max(1, totalSlots - 1);

  cctx.save();
  cctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  cctx.strokeStyle = color;
  cctx.lineWidth = lineWidth;
  cctx.lineJoin = 'round';
  cctx.lineCap = 'round';
  cctx.setLineDash(dash);
  cctx.beginPath();
  let firstX = x0, lastX = x0 + pw;
  for (let i = 0; i < arr.length; i++) {
    const ageSlots = arr.length - 1 - i;
    const x = x0 + pw - (ageSlots / denom) * pw;
    const clamped = Math.max(-1.05, Math.min(1.05, arr[i] / scaleMax));
    const y = midY - clamped * halfH;
    if (i === 0) {
      firstX = x;
      cctx.moveTo(x, y);
    } else {
      cctx.lineTo(x, y);
    }
    lastX = x;
  }
  cctx.stroke();

  if (fillArea && arr.length >= 2) {
    cctx.lineTo(lastX, midY);
    cctx.lineTo(firstX, midY);
    cctx.closePath();
    cctx.fillStyle = 'rgba(22, 182, 197, 0.08)';
    cctx.fill();
  }
  cctx.restore();
}

// --- Pemandu napas visual (On/Off + target BPM + countdown fase sinkron timer) ---
function setPacer(bpm) {
  pacerBpm = bpm;
  if (pacerRafId !== null) {
    cancelAnimationFrame(pacerRafId);
    pacerRafId = null;
  }
  lastPacerInhale = null;
  lastPacerCountdown = '';

  const enabled = bpm > 0;
  pacerVisual.classList.toggle('is-open', enabled);
  pacerVisual.setAttribute('aria-hidden', String(!enabled));
  pacerTargets.classList.toggle('is-visible', enabled);
  pacerTargets.setAttribute('aria-hidden', String(!enabled));
  targetBtns.forEach((b) => { b.disabled = !enabled; });

  if (!enabled) {
    if (pacerFill) pacerFill.style.transform = 'scaleX(0)';
    if (pacerTrack) pacerTrack.setAttribute('aria-valuenow', '0');
    return;
  }

  const cycleSec = (60 / bpm).toFixed(1).replace('.', ',');
  pacerTarget.textContent = `Target: ${bpm} bpm · ${cycleSec} dtk/siklus`;
  pacerStart = performance.now() / 1000;

  function animatePacer() {
    if (pacerBpm <= 0) return;
    const elapsed = performance.now() / 1000 - pacerStart;
    const period = 60 / pacerBpm;
    const inCycle = elapsed % period;
    const phase = inCycle / period;
    const inhale = phase < 0.5;
    const level = 0.5 * (1 - Math.cos(2 * Math.PI * phase));

    // Countdown durasi fase aktual (sinkron langsung dengan timer breathing guide)
    const halfPeriod = period * 0.5;
    const phaseRemain = inhale ? (halfPeriod - inCycle) : (period - inCycle);
    const countdownText = `${Math.max(0.1, phaseRemain).toFixed(1).replace('.', ',')} dtk`;

    if (inhale !== lastPacerInhale) {
      lastPacerInhale = inhale;
      setTextSmooth(pacerCue, inhale ? 'Tarik Napas' : 'Hembuskan');
      if (pacerBody) pacerBody.dataset.phase = inhale ? 'inhale' : 'exhale';
      const phaseColor = inhale ? '#16B6C5' : '#169B71';
      pacerOrb.style.background = phaseColor;
      if (pacerHalo) {
        pacerHalo.style.background = inhale ? 'rgba(22, 182, 197, 0.22)' : 'rgba(22, 155, 113, 0.20)';
      }
      pacerFill.style.background = phaseColor;
    }

    if (pacerCountdown && countdownText !== lastPacerCountdown) {
      lastPacerCountdown = countdownText;
      pacerCountdown.textContent = countdownText;
    }

    if (prefersReducedMotion()) {
      pacerOrb.style.transform = 'scale(0.85)';
      if (pacerHalo) pacerHalo.style.transform = 'scale(0.95)';
    } else {
      pacerOrb.style.transform = `scale(${(0.55 + 0.45 * level).toFixed(3)})`;
      if (pacerHalo) pacerHalo.style.transform = `scale(${(0.72 + 0.48 * level).toFixed(3)})`;
    }

    pacerFill.style.transform = `scaleX(${level.toFixed(4)})`;
    if (pacerTrack) pacerTrack.setAttribute('aria-valuenow', String(Math.round(level * 100)));

    pacerRafId = requestAnimationFrame(animatePacer);
  }
  pacerRafId = requestAnimationFrame(animatePacer);
}

chkPacer.addEventListener('change', () => {
  setPacer(chkPacer.checked ? selectedPacerBpm : 0);
});

targetBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedPacerBpm = Number(btn.dataset.bpm);
    targetBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.bpm) === selectedPacerBpm));
    if (chkPacer.checked) setPacer(selectedPacerBpm);
  });
});

// --- Ekspor grafik PNG & data CSV (tanpa video) ---
btnExportPng.addEventListener('click', () => {
  drawChart(lastResult, { instant: true });
  const link = document.createElement('a');
  const tag = activeMethod === 'classical' ? 'metode_a_klasik' : 'metode_b_pose';
  link.download = `sinyal_napas_${tag}.png`;
  link.href = chart.toDataURL('image/png');
  link.click();
});

btnExportCsv.addEventListener('click', () => {
  if (!lastResult || !lastResult.stages) return;
  const { tWindow, rawWindow, rawDetrendedWindow, window: proc } = lastResult.stages;
  const rows = ['t_sec,raw_binned,raw_detrended,processed'];
  for (let i = 0; i < proc.length; i++) {
    const t = (tWindow[i] ?? i * DEFAULT_CFG.binSec).toFixed(2);
    const rb = (rawWindow?.[i] ?? 0).toFixed(6);
    const rd = (rawDetrendedWindow?.[i] ?? 0).toFixed(6);
    const pr = proc[i].toFixed(6);
    rows.push(`${t},${rb},${rd},${pr}`);
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const tag = activeMethod === 'classical' ? 'metode_a_klasik' : 'metode_b_pose';
  link.download = `sinyal_napas_${tag}.csv`;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// Sinkron dengan CSS #video, #overlay { object-fit: cover; object-position: 50% 68%; }
const VIDEO_OBJ_POS_X = 0.5;
const VIDEO_OBJ_POS_Y = 0.68;

// Konversi koordinat pointer -> koordinat piksel canvas dengan memperhitungkan object-fit: cover, object-position, & mirror
function clientToCanvas(e) {
  const rect = overlay.getBoundingClientRect();
  const cw = overlay.width || 1;
  const ch = overlay.height || 1;
  const scale = Math.max(rect.width / cw, rect.height / ch);
  const drawW = cw * scale;
  const drawH = ch * scale;
  const offX = (rect.width - drawW) * VIDEO_OBJ_POS_X;
  const offY = (rect.height - drawH) * VIDEO_OBJ_POS_Y;

  const xDisp = Math.max(0, Math.min(cw, (e.clientX - rect.left - offX) / scale));
  const y = Math.max(0, Math.min(ch, (e.clientY - rect.top - offY) / scale));
  return {
    x: isMirrored() ? cw - xDisp : xDisp,
    y,
  };
}

function normalizeRect(p1, p2) {
  const x = Math.round(Math.min(p1.x, p2.x));
  const y = Math.round(Math.min(p1.y, p2.y));
  const w = Math.round(Math.abs(p2.x - p1.x));
  const h = Math.round(Math.abs(p2.y - p1.y));
  return { x, y, w, h };
}

overlay.addEventListener('pointerdown', (e) => {
  if (!running || activeMethod !== 'classical') return;
  overlay.setPointerCapture(e.pointerId);
  dragStart = clientToCanvas(e);
  dragCurrent = dragStart;
});

overlay.addEventListener('pointermove', (e) => {
  if (!dragStart) return;
  dragCurrent = clientToCanvas(e);
});

function finishDrag() {
  if (!dragStart || !dragCurrent) return;
  const box = normalizeRect(dragStart, dragCurrent);
  dragStart = null;
  dragCurrent = null;
  if (box.w >= 24 && box.h >= 24 && classicalTracker) {
    roi = box;
    classicalTracker.setRoi(roi.x, roi.y, roi.w, roi.h);
    resetMeasurement();
    setStatus('ROI diperbarui — mengumpulkan data 15 detik…', 'warn');
  }
}

overlay.addEventListener('pointerup', finishDrag);
overlay.addEventListener('pointercancel', finishDrag);

btnClassical.addEventListener('click', () => switchMethod('classical'));
btnPose.addEventListener('click', () => switchMethod('pose'));

btnStart.addEventListener('click', () => {
  if (running) stopCamera();
  else startCamera();
});

btnResetRoi.addEventListener('click', () => {
  if (!running || !defaultRoi || !classicalTracker) return;
  roi = { ...defaultRoi };
  classicalTracker.setRoi(roi.x, roi.y, roi.w, roi.h);
  resetMeasurement();
  setStatus('ROI dikembalikan ke posisi default — mengumpulkan data…', 'warn');
});

btnResetSignal.addEventListener('click', () => {
  if (!running) return;
  resetMeasurement();
  setStatus('Sinyal direset — memulai pengukuran baru…', 'warn');
});

chkShowRaw.addEventListener('change', () => {
  rawLayerTarget = chkShowRaw.checked ? 1 : 0;
  legendRaw.classList.toggle('is-dimmed', !chkShowRaw.checked);
  drawChart(lastResult);
  if (!running && chartNeedsAnim) scheduleChartTransition();
});

if (chkMirror) {
  chkMirror.addEventListener('change', applyMirrorUi);
  applyMirrorUi();
}

window.addEventListener('resize', () => drawChart(lastResult, { instant: true }));

boot();
