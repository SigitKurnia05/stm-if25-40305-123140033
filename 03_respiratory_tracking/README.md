# Respiratory Tracking dari Gerak Bahu

Tugas 3, IF25-40305 Sistem Teknologi Multimedia<br>
Sigit Kurnia Hartawan (123140033)

[![Demo App](https://img.shields.io/badge/Demo%20App-Buka%20di%20Browser-2ea44f?style=for-the-badge&logo=googlechrome&logoColor=white)](https://sigitkurnia05.github.io/stm-if25-40305-123140033/03_respiratory_tracking/)
[![Video Demo](https://img.shields.io/badge/Video%20Demo-YouTube-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/5dKeNWW0W2E)

[![Video demo respiratory tracking](https://img.youtube.com/vi/5dKeNWW0W2E/maxresdefault.jpg)](https://youtu.be/5dKeNWW0W2E)

_Klik gambar di atas untuk memutar video demo di YouTube._

Aplikasi ini membaca webcam secara langsung di browser, melacak naik-turunnya bahu saat bernapas, lalu menghitung laju napas dalam napas per menit (bpm). Ada dua metode pelacakan yang bisa dipilih lewat tombol di app:

- Metode A (klasik): Lucas-Kanade optical flow di dalam ROI bahu, memakai OpenCV.js.
- Metode B (pose): titik bahu #11 dan #12 dari MediaPipe Pose Landmarker.

Kedua metode menghasilkan sinyal dengan format yang sama, lalu masuk ke pipeline preprocessing dan estimasi yang sama. Dengan begitu perbandingan keduanya adil.

---

## 1. Cara Pakai

1. Buka link app di Chrome atau Edge, klik **Mulai Kamera**, lalu izinkan akses webcam.
2. Duduk tegak sekitar 60–90 cm dari kamera. Usahakan cahaya datang dari depan dan kedua bahu kelihatan di layar.
3. Pilih metode:
   - Metode A: geser kotak biru supaya pas di tepi bahu. Kalau berantakan, tekan **Reset ROI** untuk kembali ke kotak bawaan.
   - Metode B: tidak perlu mengatur apa pun, titik bahu langsung terdeteksi.
4. Bernapas seperti biasa dan jangan banyak bergerak. Angka pertama muncul setelah 15 detik dan stabil setelah jendela penuh 30 detik. Sebelum itu app menampilkan status "Mengumpulkan data".
5. Kartu **Sesudah Preprocessing** dan **Tanpa Preprocessing (Mentah)** bisa dibandingkan langsung, begitu juga grafik sinyalnya. Untuk latihan ritme ada **Pemandu Napas** (10 / 15 / 24 bpm). Grafik dan data sinyal bisa disimpan lewat tombol **Unduh PNG / CSV**.

---

## 2. Rancangan Pipeline

Semua proses berjalan di browser dan video tidak dikirim ke server. Metode A dan B sama-sama mengeluarkan data `{ y, ok, points }`, jadi tahap setelahnya (preprocessing sampai hitung bpm) persis sama untuk kedua metode.

![Diagram rancangan pipeline respiratory tracking](img/rancangan_pipeline.png)

### Alasan tiap langkah dan akibatnya kalau dibuang

| Tahap | Fungsi dan alasan | Kalau dibuang |
|---|---|---|
| Grayscale + CLAHE (Metode A) | Meratakan kontras lokal di dalam ROI bahu sebelum mencari titik sudut, supaya titik tetap terbaca walau cahaya berubah atau bajunya gelap. | Saat cahaya redup atau berubah, tepi bahu jadi kurang kontras. `goodFeaturesToTrack` susah menemukan titik dan optical flow sering putus. |
| Forward-backward check + median `dy` (Metode A) | Titik dilacak maju (`prev` ke `curr`) lalu dilacak balik (`curr` ke `prev`). Titik yang posisi baliknya meleset lebih dari 2,5 px dibuang, lalu diambil median `dy` dari titik yang tersisa. | Titik yang nyasar ke latar belakang atau bayangan ikut dihitung dan membuat lonjakan palsu di sinyal `y(t)`. |
| Cumulative sum `dy` + redeteksi berkala (Metode A) | Titik dideteksi ulang tiap 30 frame atau saat titik valid tinggal sedikit. Karena `accumY` hanya menjumlahkan `dy` dari titik yang sama di dua frame berurutan, sinyal tetap nyambung saat redeteksi. | Kalau yang dipakai rata-rata posisi `y` absolut, grafik melompat setiap kali titik diganti dan hasil FFT rusak. |
| Normalisasi lebar bahu EMA (Metode B) | Sinyal dihitung sebagai `(y0 - yMid) / smoothWidth`, dengan lebar bahu dihaluskan EMA (`alpha = 0,05`). Skala sinyal jadi tidak berubah walau jarak ke kamera berubah. | Duduk lebih dekat atau lebih jauh mengubah amplitudo sinyal. Kalau dibagi lebar bahu mentah tiap frame, getaran horizontal landmark malah ikut masuk ke sinyal vertikal. |
| 1. Time-binning 10 Hz (0,1 s) | Sampel dirata-rata per bin 0,1 detik berdasarkan timestamp asli, bukan nomor frame. Bin yang kosong diisi interpolasi linear. | FPS webcam naik-turun (misalnya 15–30 fps). Kalau filter dan FFT memakai indeks frame, frekuensi napas yang terbaca jadi salah. |
| 2. Spike clamping berbasis MAD | Lonjakan antar-sampel yang lebih besar dari `4,5 x robustSigma` (`robustSigma = 1,4826 x MAD`) dipangkas. Persentase sampel yang dipangkas dicatat sebagai `motionRatio`. | Gerakan tiba-tiba atau badan goyang menghasilkan puncak besar yang menutupi gelombang napas dan merusak spektrum. |
| 3. Linear detrend | Membuang kemiringan garis lurus akibat badan pelan-pelan condong atau drift dari cumulative sum Metode A, sebelum masuk filter. | Offset dan kemiringan besar menimbulkan efek tepi saat difilter, dan frekuensi sangat rendah mendominasi spektrum. |
| 4. Band-pass zero-phase `filtfilt` 0,1–0,7 Hz | Butterworth orde 2 yang dijalankan maju lalu mundur, dengan odd-reflection padding. Pitanya sesuai rentang napas manusia, 6–42 napas/menit. | Drift lambat (< 0,1 Hz) dan getaran cepat (> 0,7 Hz) ikut terbaca dan mengacaukan bpm. Kalau filter hanya dijalankan satu arah, transien awalnya panjang dan posisi puncak ikut bergeser. |
| 5. Centered moving average 0,5 s | Perataan simetris 5 sampel untuk menghaluskan riak kecil tanpa menggeser posisi puncak. | Riak kecil di puncak napas pelan bisa terbaca sebagai dua puncak yang berdekatan. |
| 6. FFT (Hann + zero-pad 512 + parabola) + hitung puncak | Jendela Hann mengurangi kebocoran spektrum. Zero-padding 512 dan interpolasi parabola memperhalus pembacaan frekuensi. Hasilnya dicek silang dengan hitung puncak yang berjarak minimal 1,4 s. | Tanpa zero-padding dan interpolasi, resolusi FFT kasar (sekitar 2 bpm per bin). Tanpa jarak minimal antar-puncak, noise cepat ikut terhitung sebagai napas. |
| 7. Quality gate + median 5 pembacaan | Estimasi hanya dipakai kalau `peakToMedian >= 8,0` dan `motionRatio <= 12%`. Jika hasil FFT dan hitung puncak selisihnya ≤ 3 bpm, yang dipakai rata-rata keduanya. Jika lebih, yang dipakai hasil FFT saja. Angka yang tampil adalah median dari 5 estimasi valid terakhir, dan angka ditahan kalau ada gerak besar. | Angka bpm gampang loncat ketika pengguna bergerak sebentar atau sinyal masih didominasi noise. |

---

## 3. Parameter Penting

### Metode A: `CLASSICAL_CFG` (`js/classical.js`)

| Parameter | Nilai | Alasan |
|---|---:|---|
| `maxCorners` / `qualityLevel` / `minDistance` | 80 / 0,03 / 8 px | Cukup untuk menangkap titik sudut di tepi bahu dan kerah walau bajunya agak polos. |
| `lkWinSize` / `lkMaxLevel` | 21 / 3 | Jendela 21x21 px dengan 3 level piramida cukup stabil untuk gerak bahu pelan sampai cepat. |
| `fbMaxError` | 2,5 px | Membuang titik yang pelacakannya meleset karena bayangan atau perubahan kecil. |
| `minValidPoints` / `redetectEvery` | 5 titik / 30 frame | Tetap jalan di ROI kecil, dan titik diperbarui berkala tanpa membuat sinyal melompat. |
| `claheClip` / `claheTile` | 2,0 / 8 | Menjaga kontras lokal saat cahaya berubah tanpa memperkuat noise berlebihan. |

### Metode B: `POSE_CFG` (`js/pose.js`)

| Parameter | Nilai | Alasan |
|---|---:|---|
| `leftShoulderIdx` / `rightShoulderIdx` | 11 / 12 | Indeks bahu kiri dan kanan di MediaPipe Pose Landmarker. |
| `minVisibility` / `minShoulderWidth` | 0,45 / 0,05 | Frame diabaikan kalau bahu kurang jelas atau keluar dari layar. |
| `widthEmaAlpha` | 0,05 | Lebar bahu untuk normalisasi dihaluskan supaya tidak ikut bergetar tiap frame. |

### Pipeline sinyal: `DEFAULT_CFG` (`js/signal.js`) dan `js/main.js`

| Parameter | Nilai | Alasan |
|---|---:|---|
| `fsTarget` / `binSec` | 10 Hz / 0,1 s | Jauh di atas batas Nyquist untuk napas (maks 0,7 Hz, butuh minimal 1,4 Hz) dan tetap ringan. |
| `spikeSigma` / `maxMotionRatio` | 4,5 / 0,12 | Menahan lonjakan gerak mendadak, dan menandai gerak kalau lebih dari 12% sampel terpangkas. |
| `fLow` / `fHigh` / `filterOrder` | 0,1 Hz / 0,7 Hz / 2 | Pita napas 6–42 bpm. Karena dijalankan maju-mundur, redamannya setara orde 4 tanpa geser fase. |
| `smoothN` | 5 (0,5 s) | Menghaluskan riak kecil supaya puncak gelombang lebih bersih. |
| `minWindowSec` / `windowSec` | 15 s / 30 s | Angka awal keluar di detik ke-15, jendela penuh di detik ke-30. |
| `fftSize` / `minPeakDistSec` / `peakToMedianMin` | 512 / 1,4 s / 8,0 | FFT lebih halus, puncak ganda di atas ~42,8 bpm dicegah, dan sinyal acak yang tidak periodik ditolak. |
| `BPM_HISTORY_LEN` / batas selisih FFT–puncak | 5 / 3 bpm | Median 5 pembacaan meredam loncatan, dan hasil hitung puncak hanya ikut dipakai kalau tidak jauh dari FFT. |

---

## 4. Bukti Manfaat Preprocessing (Sebelum vs Sesudah)

Pengaruh tiap tahap diuji dengan ablasi, memakai modul `js/signal.js` dan `js/dsp.js` yang sama dengan app. Datanya sinyal napas sintetis yang dibuat mirip hasil webcam: amplitudo 1,2 unit, FPS acak 22–30 fps, ditambah drift postur `0,35*t + 3,5*sin(2*pi*0,03t)`, jitter 2,4 Hz, noise acak, dan satu sentakan gerak +4,5 unit. Data sintetis dipakai karena laju napas aslinya diketahui pasti. Bukti dari webcam asli ada di bagian 5 (kolom "Tanpa Filter").

![Perbandingan sinyal dan spektrum sebelum vs sesudah preprocessing](img/preprocessing_before_after.png)

| Skenario | Tahap preprocessing | FFT bpm | Peak bpm | Galat FFT (bpm) | Rasio puncak/median |
|---|---|---:|---:|---:|---:|
| Pelan (9 bpm) | Tanpa preprocessing | 9,15 | 150,00 | 0,15 | 56,4x |
| | Detrend saja | 9,20 | 13,33 | 0,20 | 56,4x |
| | Detrend + band-pass 0,1–0,7 Hz | 9,18 | 9,52 | 0,18 | 54,5x |
| | Pipeline penuh (+ spike clamp + MA) | 9,18 | 9,52 | 0,18 | 60,6x |
| Normal (15 bpm) | Tanpa preprocessing | 14,81 | 150,00 | 0,19 | 55,9x |
| | Detrend saja | 14,82 | 15,79 | 0,18 | 55,0x |
| | Detrend + band-pass 0,1–0,7 Hz | 14,82 | 15,19 | 0,18 | 79,0x |
| | Pipeline penuh (+ spike clamp + MA) | 14,81 | 15,19 | 0,19 | 91,3x |
| Cepat (24 bpm) | Tanpa preprocessing | 24,22 | 150,00 | 0,22 | 53,8x |
| | Detrend saja | 24,22 | 24,00 | 0,22 | 53,4x |
| | Detrend + band-pass 0,1–0,7 Hz | 24,22 | 24,00 | 0,22 | 65,8x |
| | Pipeline penuh (+ spike clamp + MA) | 24,22 | 24,00 | 0,22 | 63,8x |

Yang bisa dilihat dari tabel:

1. Tanpa preprocessing, hitung puncak meleset jauh ke 150 bpm karena jitter 2,4 Hz terbaca sebagai napas. Di spektrum, drift juga mendominasi bagian di bawah 5 bpm.
2. FFT mentah ternyata sudah dekat dengan nilai asli. Ini karena pencarian puncak FFT memang dibatasi ke pita 0,1–0,7 Hz, jadi drift dan jitter di luar pita tidak ikut dipilih. Manfaat preprocessing paling terasa di hitung puncak dan di kebersihan bentuk sinyal.
3. Band-pass `filtfilt` membuang drift dan jitter sekaligus tanpa menggeser posisi puncak. Hitung puncak pun langsung turun dari 150 bpm ke sekitar nilai asli.
4. Spike clamping menaikkan rasio puncak/median pada skenario normal yang ada sentakan gerak, dari 79,0x menjadi 91,3x. Pada skenario pelan dan cepat efeknya kecil, bahkan di skenario cepat sedikit turun (65,8x ke 63,8x).

---

## 5. Hasil Uji Mandiri (Webcam Live, 1 Menit)

Uji dilakukan dengan webcam laptop, posisi duduk tegak sekitar 60–90 cm dari kamera. Saya bernapas mengikuti Pemandu Napas (10 / 15 / 24 bpm) sambil menghitung napas sendiri selama 60 detik (satu tarik + satu hembus dihitung 1). Angka app dicatat setelah status berubah hijau (Stabil, jendela 30 detik penuh).

| Kondisi | Metode | Hitung manual (1 menit) | Estimasi app (bpm) | Tanpa filter (bpm) | Galat absolut (bpm) | Catatan |
|---|---|---:|---:|---:|---:|---|
| Pelan (~10 bpm) | A (Klasik / LK) | 11 | 10,2 | 10,2 | 0,8 | FFT 10,2, peak 10,2 (mentah 14,6), SNR 249,0x, 26 FPS |
| Pelan (~10 bpm) | B (Pose / MediaPipe) | 11 | 9,8 | 9,8 | 1,2 | FFT 9,7, peak mentah 21,4, SNR 23,1x, 18 FPS |
| Normal (~15 bpm) | A (Klasik / LK) | 16 | 15,1 | 15,2 | 0,9 | FFT 15,2, peak 15,4, SNR 694,2x, 25 FPS |
| Normal (~15 bpm) | B (Pose / MediaPipe) | 16 | 15,4 | 14,6 | 0,6 | FFT 14,6, peak 16,2 (mentah 22,2), SNR 28,1x, 22 FPS |
| Cepat (~24 bpm) | A (Klasik / LK) | 24 | 23,8 | 23,8 | 0,2 | FFT 23,8, peak 24,0 (mentah 22,2), SNR 13,2x, 28 FPS |
| Cepat (~24 bpm) | B (Pose / MediaPipe) | 22 | 18,3 | 19,0 | 3,7 | FFT 18,7, peak 22,2 (mentah 28,6), SNR 19,2x, 21 FPS |

SNR di tabel adalah rasio daya puncak terhadap median daya di pita napas (`peakToMedian`), bukan SNR dalam arti dB.

Rata-rata galat absolut (MAE):

- Metode A: 0,63 bpm (galat 0,2–0,9 bpm).
- Metode B: 1,83 bpm (galat 0,6–1,2 bpm untuk napas pelan dan normal, lalu 3,7 bpm untuk napas cepat).

### Tangkapan layar

Metode A, napas normal (15,1 bpm, SNR 694,2x):

![Tangkapan layar Metode A LK Optical Flow napas normal](img/metode_a_normal.png)

Metode B, napas normal (15,4 bpm, mentah 14,6 bpm, peak mentah 22,2):

![Tangkapan layar Metode B MediaPipe Pose napas normal](img/metode_b_normal.png)

Metode A, napas cepat (23,8 bpm, manual 24, galat 0,2 bpm):

![Tangkapan layar Metode A LK Optical Flow napas cepat](img/metode_a_cepat.png)

### Analisis

1. **Metode A** stabil di ketiga kecepatan, asalkan ROI pas di bahu dan tepi bajunya cukup kontras. Titik optical flow mengikuti gerak bahu dengan halus. Ini terlihat dari SNR yang tinggi (249,0x saat pelan, 694,2x saat normal) dan galat 0,2 bpm saat napas cepat. Selisih 0,8–0,9 bpm saat pelan dan normal kemungkinan karena cara menghitungnya berbeda. Hitungan manual mencakup 60 detik penuh, termasuk napas yang terpotong di awal dan akhir. App hanya membaca 30 detik terakhir, yang temponya mengikuti pemandu (10 dan 15 bpm).
2. **Metode B** cukup akurat untuk napas normal (galat 0,6 bpm), tetapi meleset saat napas cepat. Gerak bahu saat napas cepat lebih kecil, sedangkan posisi landmark dari model *lite* bergetar tiap frame (garis oranye di grafik terlihat bergerigi). Akibatnya puncak FFT turun ke 18,7 bpm. Hitung puncak setelah filter sebenarnya sudah dekat dengan hitungan manual (22,2 bpm). Namun selisihnya dengan FFT lebih dari 3 bpm, jadi app hanya memakai nilai FFT dan angka akhirnya 18,3 bpm.
3. **Preprocessing** di uji live paling terlihat pada hitung puncak. Tanpa filter, hitung puncak sering meleset: Metode A pelan 14,6 menjadi 10,2, Metode B normal 22,2 menjadi 16,2, dan Metode B cepat 28,6 menjadi 22,2. Untuk FFT, perbaikannya kecil. Contoh paling jelas ada di Metode B normal, dari 14,6 menjadi 15,4 bpm (manual 16).

---

## 6. Perbandingan Metode dan Kesimpulan

| Aspek | Metode A (Klasik / LK optical flow) | Metode B (Pose / MediaPipe #11 dan #12) |
|---|---|---|
| Akurasi uji mandiri (MAE) | 0,63 bpm, konsisten dari pelan sampai cepat. | 1,83 bpm. Bagus di pelan dan normal, tetapi galat naik saat napas cepat. |
| Kualitas sinyal (SNR) | 13,2x–694,2x, kurva lebih halus. | 19,2x–28,1x, ada getaran kecil antar-frame dari model *lite*. |
| Kecepatan | 25–28 FPS, karena hanya menghitung di dalam ROI. | 18–22 FPS, karena ada inferensi model pose tiap frame. |
| Kemudahan pakai | ROI harus diletakkan di tepi bahu yang cukup kontras. | Lebih praktis, bahu langsung terdeteksi dan tetap jalan di baju polos. |
| Ketahanan terhadap gerak | `cumsum(dy)` bisa membawa drift kalau badan bergeser. ROI juga tidak ikut berpindah kalau posisi duduk berubah. | Memakai posisi absolut yang dinormalisasi lebar bahu, jadi lebih tahan terhadap perubahan posisi dan jarak. |

Kesimpulan:

- Dari uji 1 menit, Metode A (LK optical flow + CLAHE + forward-backward check) paling akurat dengan MAE 0,63 bpm. SNR dan FPS-nya juga paling tinggi. Syaratnya, pengguna duduk tenang dan ROI tepat di bahu.
- Metode B lebih mudah dipakai karena tidak perlu mengatur ROI, dan cukup akurat untuk napas normal (galat 0,6 bpm). Kalau pengguna banyak berpindah posisi, Metode B lebih aman dipakai.
- Tahap preprocessing yang paling berpengaruh adalah band-pass zero-phase 0,1–0,7 Hz. Tahap inilah yang membuat hitung puncak berhenti meleset dan bentuk sinyal jadi bersih. Time-binning 10 Hz wajib ada supaya frekuensi terbaca benar walau FPS tidak tetap. Spike clamping, quality gate, dan median 5 pembacaan tidak banyak mengubah angka, tetapi menjaga angka tetap stabil saat ada gerakan.

---

## 7. Keterbatasan dan Privasi

Privasi: semua pemrosesan (OpenCV.js dan MediaPipe) berjalan di browser pengguna. Video webcam tidak disimpan dan tidak dikirim ke server. Tombol Unduh PNG/CSV hanya menyimpan grafik dan angka sinyal ke komputer pengguna, dan hanya kalau tombolnya diklik.

Keterbatasan:

1. Gerakan besar yang berulang, misalnya berbicara, menoleh, atau tangan lewat di depan bahu, menaikkan `motionRatio`. Selama itu angka bpm ditahan sampai pengguna tenang lagi.
2. Di Metode A, ROI tidak mengikuti badan. Kalau posisi duduk bergeser, ROI harus dipasang ulang. Baju yang benar-benar polos di dalam ROI juga membuat titik sudut sulit ditemukan.
3. Di Metode B, model *lite* cukup bergetar sehingga napas cepat dengan gerak bahu kecil cenderung terbaca lebih rendah.
4. Angka pertama baru keluar setelah 15 detik, dan baru stabil setelah 30 detik.
5. Uji mandiri hanya dilakukan oleh satu orang, dengan satu webcam dan satu kondisi cahaya. Hasilnya bisa berbeda untuk orang, kamera, atau pencahayaan lain.

---

## 8. Cara Menjalankan di Lokal

Kamera hanya bisa diakses lewat HTTPS atau `localhost`, jadi file `index.html` tidak bisa dibuka langsung dengan dobel klik. Jalankan server lokal:

```bash
cd 03_respiratory_tracking
python -m http.server 8000 --bind 127.0.0.1
```

Lalu buka `http://127.0.0.1:8000/` di Chrome atau Edge. Semua library (OpenCV.js, MediaPipe, dan model pose) sudah ada di folder `vendor/`, jadi tidak perlu instal apa pun.

---

## 9. Penggunaan AI

- Saya kerjakan sendiri: rancangan pipeline (pemilihan metode A dan B, titik/ROI yang dilacak, urutan preprocessing dari time-binning sampai band-pass, cara estimasi FFT dan hitung puncak, serta pemilihan parameter), pengambilan data uji mandiri, dan analisis hasil.
- Dibantu AI: tampilan web dan CSS, integrasi kamera dengan OpenCV.js dan MediaPipe, gambar grafik real-time di canvas, debugging, dan perapian bahasa README ini.
