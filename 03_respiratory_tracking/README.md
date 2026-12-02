<div align="center">

# Respiratory Tracking dari Gerak Bahu

**Tugas 3 | IF25-40305 Sistem Teknologi Multimedia**

![JavaScript](https://img.shields.io/badge/JavaScript-ES6-F7DF1E?logo=javascript&logoColor=172B3A)
![OpenCV.js](https://img.shields.io/badge/OpenCV.js-4.x-5C3EE8?logo=opencv&logoColor=white)
![MediaPipe](https://img.shields.io/badge/MediaPipe-Pose-0097A7?logo=google&logoColor=white)
[![Deploy](https://img.shields.io/badge/deploy-GitHub%20Pages-181717?logo=github&logoColor=white)](https://sigitkurnia05.github.io/stm-if25-40305-123140033/03_respiratory_tracking/)

**[Coba Aplikasi](https://sigitkurnia05.github.io/stm-if25-40305-123140033/03_respiratory_tracking/)** | **[Rancangan Pipeline](#2-rancangan-pipeline)** | **[Hasil Uji](#5-hasil-uji-mandiri-webcam-live-1-menit)**

</div>

Aplikasi webcam berbasis browser untuk memantau laju napas (napas per menit / BPM) dari naik-turunnya bahu secara langsung. Aplikasi ini membandingkan dua metode pelacakan, yaitu **Metode A (Klasik, Lucas-Kanade Optical Flow)** dan **Metode B (Pose, MediaPipe Pose Landmarker)**, dengan pipeline pengolahan sinyal yang sama supaya hasilnya bisa dibandingkan secara adil.

- **URL App (GitHub Pages)**: https://sigitkurnia05.github.io/stm-if25-40305-123140033/03_respiratory_tracking/
- **Video Demo (1-3 menit)**: `[nyusul]`

---

## 1. Cara Pakai

1. Buka alamat aplikasi lewat browser (Chrome atau Edge melalui HTTPS atau `localhost`), klik **Mulai Kamera**, lalu izinkan akses webcam.
2. Duduk tegak dengan jarak sekitar **60-90 cm** dari kamera, pencahayaan dari depan, dan pastikan **kedua bahu terlihat jelas** di layar.
3. Pilih metode yang ingin dicoba:
   - **Metode A (Klasik, LK Optical Flow)**: geser kotak biru di area video untuk menempatkan ROI tepat di bagian bahu, atau pakai kotak bawaan / tombol **Reset ROI**.
   - **Metode B (Pose, MediaPipe)**: otomatis melacak titik bahu kiri (`#11`) dan kanan (`#12`) tanpa perlu atur ROI.
4. Bernapas biasa dan usahakan badan tidak banyak bergerak. Estimasi awal muncul setelah **15 detik**, lalu stabil pada jendela penuh **30 detik**.
5. Hasil bisa dibandingkan langsung antara kartu **Sesudah Preprocessing** dan **Tanpa Preprocessing (Mentah)** beserta grafik sinyalnya. Jika ingin latihan ritme saat pengujian, fitur **Pemandu Napas** (`10 / 15 / 24 bpm`) bisa diaktifkan, dan grafik/data sinyal bisa disimpan lewat **Unduh PNG / CSV**.

---

## 2. Rancangan Pipeline

Semua proses berjalan langsung di browser tanpa mengirim video ke server. Baik Metode A maupun Metode B dibuat menghasilkan format data yang sama `{ y, ok, points }`, sehingga tahap preprocessing sampai perhitungan BPM di belakangnya berjalan identik.

![Diagram rancangan pipeline respiratory tracking](img/rancangan_pipeline.png)

### Alasan Tiap Langkah dan Efek Jika Dihilangkan

| Tahap | Fungsi dan Alasan Dipakai | Efek Jika Langkah Ini Dibuang |
|---|---|---|
| **Grayscale + CLAHE** (Metode A) | Meratakan kontras lokal di dalam ROI bahu sebelum mencari titik sudut supaya tetap kebaca meski cahaya berubah atau baju gelap. | Saat cahaya agak redup atau berubah, kontras tepi bahu melemah sehingga `goodFeaturesToTrack` kesulitan dapat titik dan optical flow sering putus. |
| **Forward-Backward Check + Median `dy`** (Metode A) | Titik dilacak maju (`prev` ke `curr`) lalu dibalik (`curr` ke `prev`). Titik dengan selisih posisi > 2,5 px dibuang, lalu diambil nilai tengah (median) dari `dy`. | Titik nyasar di latar belakang atau bayangan akan menarik nilai rata-rata dan menimbulkan lonjakan palsu pada sinyal `y(t)`. |
| **Cumulative Sum `dy` + Redeteksi Berkala** (Metode A) | Titik fitur disegarkan ulang tiap 30 frame atau saat jumlah titik valid terlalu sedikit. Karena `accumY` menjumlahkan perubahan `delta-y` antar-frame dari titik yang sama, sinyal tetap nyambung saat redeteksi. | Kalau langsung mengambil rata-rata posisi absolut `y`, grafik akan melompat setiap kali titik dideteksi ulang dan merusak hasil FFT. |
| **Normalisasi Lebar Bahu EMA** (Metode B) | Menghitung `(y0 - yMid) / smoothWidth` dengan lebar bahu yang dihaluskan EMA (`alpha = 0,05`) supaya skala sinyal tidak berubah saat jarak ke kamera berubah. | Tanpa normalisasi, duduk terlalu dekat atau jauh mengubah amplitudo sinyal. Kalau dibagi lebar bahu mentah tiap frame, getaran horizontal landmark malah ikut masuk ke sinyal vertikal. |
| **1. Time-Binning 10 Hz (`0,1 s`)** | Merata-ratakan sampel berdasarkan timestamp asli ke grid tetap 10 Hz, sekaligus mengisi bin kosong lewat interpolasi linear. | FPS webcam bisa naik-turun (misal 15-30 fps). Kalau filter dan FFT dihitung pakai indeks frame, pembacaan frekuensi napas jadi meleset. |
| **2. Spike Clamping berbasis MAD** | Membatasi lonjakan mendadak antar-sampel yang melewati `4,5 x robustSigma` (`1,4826 x MAD`) sambil menghitung persentase gerak (`motionRatio`). | Gerakan bahu tiba-tiba atau badan goyang menghasilkan puncak besar yang menutupi gelombang napas dan merusak spektrum. |
| **3. Linear Detrend** | Menghapus kemiringan garis lurus akibat badan perlahan condong atau akumulasi drift pada Metode A sebelum difilter. | Offset DC dan kemiringan besar menimbulkan efek tepi saat difilter dan membuat komponen frekuensi rendah mendominasi spektrum. |
| **4. Zero-Phase Band-pass `filtfilt` (0,1-0,7 Hz)** | Filter Butterworth orde 2 yang dijalankan maju lalu mundur dengan odd-reflection padding di rentang napas manusia (6-42 napas/menit). | Tanpa band-pass, drift lambat (< 0,1 Hz) dan getaran cepat (> 0,7 Hz) mengacaukan angka BPM. Jika filter hanya dijalankan searah, transien awal panjang dan fase puncak ikut bergeser. |
| **5. Centered Moving Average `0,5 s`** | Perataan simetris ringan (5 sampel) untuk menghaluskan riak kecil sisa di dalam pita napas tanpa menggeser letak puncak. | Riak kecil di puncak gelombang napas pelan bisa terbaca sebagai dua puncak yang berdekatan. |
| **6. FFT (Hann + Zero-pad 512 + Parabolic) + Peak Counting** | Jendela Hann mengurangi kebocoran spektrum, zero-padding 512 dan interpolasi parabola memperhalus resolusi frekuensi, lalu dicek silang dengan hitung puncak berjarak minimal `1,4 s`. | Tanpa zero-padding dan interpolasi parabola, resolusi FFT terlalu kasar (~2 bpm per bin). Tanpa jarak minimal antar-puncak, noise cepat mudah ikut terhitung. |
| **7. Quality Gate + Median 5 Pembacaan** | Memeriksa `peakToMedian >= 8,0` dan `motionRatio <= 12%`, lalu mengambil median dari 5 estimasi valid terakhir (angka ditahan sementara bila ada gerak besar). | Angka BPM jadi gampang loncat-loncat ketika pengguna bergerak sebentar atau saat sinyal masih didominasi noise. |

---

## 3. Parameter Penting

### Metode A: `CLASSICAL_CFG` (`js/classical.js`)
| Parameter | Nilai | Alasan |
|---|---:|---|
| `maxCorners` / `qualityLevel` / `minDistance` | `80` / `0.03` / `8 px` | Cukup untuk menangkap titik sudut di tepi bahu dan kerah walau baju agak polos. |
| `lkWinSize` / `lkMaxLevel` | `21` / `3` | Ukuran jendela 21x21 px dengan 3 level piramida stabil untuk gerak bahu pelan sampai cepat. |
| `fbMaxError` | `2.5 px` | Menyaring titik yang pelacakannya meleset karena bayangan atau perubahan kecil. |
| `minValidPoints` / `redetectEvery` | `5 titik` / `30 frame` | Tetap bisa jalan pada ROI kecil sambil memperbarui titik berkala tanpa loncatan sinyal. |
| `claheClip` / `claheTile` | `2.0` / `8` | Membantu menjaga kontras lokal saat pencahayaan berubah tanpa memperkuat noise secara berlebihan. |

### Metode B: `POSE_CFG` (`js/pose.js`)
| Parameter | Nilai | Alasan |
|---|---:|---|
| `leftShoulderIdx` / `rightShoulderIdx` | `11` / `12` | Indeks landmark bahu kiri dan kanan pada MediaPipe Pose Landmarker. |
| `minVisibility` / `minShoulderWidth` | `0.45` / `0.05` | Mengabaikan frame ketika bahu kurang jelas atau keluar dari frame kamera. |
| `widthEmaAlpha` | `0.05` | Menghaluskan nilai lebar bahu untuk normalisasi agar tidak ikut bergetar tiap frame. |

### Pipeline Sinyal: `DEFAULT_CFG` (`js/signal.js`)
| Parameter | Nilai | Alasan |
|---|---:|---|
| `fsTarget` / `binSec` | `10 Hz` / `0.1 s` | Sudah jauh di atas batas Nyquist napas (maks 0,7 Hz, Nyquist 1,4 Hz) dan ringan dijalankan. |
| `spikeSigma` / `maxMotionRatio` | `4.5` / `0.12` | Menahan lonjakan gerak mendadak sekaligus mendeteksi jika >12% sampel terganggu gerak. |
| `fLow` / `fHigh` / `filterOrder` | `0.1 Hz` / `0.7 Hz` / `2` | Pita napas 6-42 bpm. Dijalankan maju-mundur (`filtfilt`) sehingga redamannya setara orde 4 tanpa geser fase. |
| `smoothN` | `5` (0,5 dtk) | Menghaluskan riak kecil agar puncak gelombang lebih bersih. |
| `minWindowSec` / `windowSec` | `15 s` / `30 s` | Estimasi awal sudah bisa keluar pada detik ke-15 dan penuh pada detik ke-30. |
| `fftSize` / `minPeakDistSec` / `peakToMedianMin` | `512` / `1.4 s` / `8.0` | Resolusi FFT cukup halus, mencegah puncak ganda >42,8 bpm, dan menolak sinyal acak non-periodik. |

---

## 4. Bukti Manfaat Preprocessing (Sebelum vs Sesudah)

Untuk melihat efek tiap tahap secara terpisah, dilakukan uji ablasi memakai modul `js/signal.js` dan `js/dsp.js` pada sinyal napas sintetis berskala webcam (amplitudo 1,2 unit, FPS acak 22-30 fps) yang dicampur drift postur (`0,35*t + 3,5*sin(2*pi*0,03t)`), jitter 2,4 Hz, noise acak, dan satu sentakan gerak `+4,5` unit.

![Perbandingan sinyal dan spektrum sebelum vs sesudah preprocessing](img/preprocessing_before_after.png)

| Skenario | Tahap Preprocessing | FFT BPM | Peak BPM | Galat FFT (bpm) | Rasio Puncak/Median |
|---|---|---:|---:|---:|---:|
| **Pelan (9 bpm)** | Tanpa preprocessing (mentah) | 9,15 | 150,00 | 0,15 | 56,4x |
| | Detrend saja | 9,20 | 13,33 | 0,20 | 56,4x |
| | Detrend + Band-pass 0,1-0,7 Hz | 9,18 | 9,52 | 0,18 | 54,5x |
| | **Pipeline penuh (+ Spike Clamp + MA)** | **9,18** | **9,52** | **0,18** | **60,6x** |
| **Normal (15 bpm)** | Tanpa preprocessing (mentah) | 14,81 | 150,00 | 0,19 | 55,9x |
| | Detrend saja | 14,82 | 15,79 | 0,18 | 55,0x |
| | Detrend + Band-pass 0,1-0,7 Hz | 14,82 | 15,19 | 0,18 | 79,0x |
| | **Pipeline penuh (+ Spike Clamp + MA)** | **14,81** | **15,19** | **0,19** | **91,3x** |
| **Cepat (24 bpm)** | Tanpa preprocessing (mentah) | 24,22 | 150,00 | 0,22 | 53,8x |
| | Detrend saja | 24,22 | 24,00 | 0,22 | 53,4x |
| | Detrend + Band-pass 0,1-0,7 Hz | 24,22 | 24,00 | 0,22 | 65,8x |
| | **Pipeline penuh (+ Spike Clamp + MA)** | **24,22** | **24,00** | **0,22** | **63,8x** |

Dari hasil di atas:
1. Tanpa preprocessing, jitter 2,4 Hz membuat hitungan puncak mentah meleset ke `150,00 bpm` dan drift mendominasi bagian frekuensi rendah (< 5 bpm).
2. Band-pass zero-phase `filtfilt` (`0,1-0,7 Hz`) membersihkan drift dan jitter sekaligus menjaga posisi puncak tetap sejajar tanpa perlu membuang warmup panjang.
3. Tambahan spike clamping berbasis MAD menaikkan rasio puncak terhadap median pada kondisi normal yang kena sentakan gerak dari `79,0x` menjadi `91,3x` (jauh di atas mentah `55,9x`).

---

## 5. Hasil Uji Mandiri (Webcam Live 1 Menit)

Pengujian langsung dilakukan memakai webcam laptop dalam posisi duduk tegak sekitar 60-90 cm. Napas diatur mengikuti **Pemandu Napas** (`10 / 15 / 24 bpm`) sambil tetap dihitung manual selama **60 detik penuh** (1 tarik napas + 1 hembusan dihitung 1). Nilai yang dicatat diambil setelah status menjadi hijau (**Stabil**, jendela penuh 30 detik).

| Kondisi Uji | Metode | Hitung Manual (1 menit) | Estimasi App (BPM) | Tanpa Filter (BPM) | Galat Absolut (bpm) | Catatan |
|---|---|---:|---:|---:|---:|---|
| Napas pelan (~10 bpm) | Metode A (Klasik / LK) | 11 | 10,2 | 10,2 | 0,8 | FFT 10,2, Peak 10,2 (mentah 14,6), SNR 249,0x, 26 FPS |
| Napas pelan (~10 bpm) | Metode B (Pose / MediaPipe) | 11 | 9,8 | 9,8 | 1,2 | FFT 9,7, Peak mentah 21,4, SNR 23,1x, 18 FPS |
| Napas normal (~15 bpm) | Metode A (Klasik / LK) | 16 | 15,1 | 15,2 | 0,9 | FFT 15,2, Peak 15,4, SNR 694,2x, 25 FPS |
| Napas normal (~15 bpm) | Metode B (Pose / MediaPipe) | 16 | 15,4 | 14,6 | 0,6 | FFT 14,6, Peak 16,2 (mentah 22,2), SNR 28,1x, 22 FPS |
| Napas cepat (~24 bpm) | Metode A (Klasik / LK) | 24 | 23,8 | 23,8 | 0,2 | FFT 23,8, Peak 24,0 (mentah 22,2), SNR 13,2x, 28 FPS |
| Napas cepat (~24 bpm) | Metode B (Pose / MediaPipe) | 22 | 18,3 | 19,0 | 3,7 | FFT 18,7, Peak 22,2 (mentah 28,6), SNR 19,2x, 21 FPS |

**Rata-rata galat (MAE):**
- **Metode A (Klasik / LK)**: **`0,63 bpm`** (galat di rentang `0,2-0,9 bpm`).
- **Metode B (Pose / MediaPipe)**: **`1,83 bpm`** (galat `0,6-1,2 bpm` saat pelan dan normal, lalu naik menjadi `3,7 bpm` saat napas cepat).

### Tangkapan Layar Uji Langsung

#### Metode A (Klasik / LK Optical Flow), Napas Normal (`15,1 bpm`, `SNR 694,2x`)
![Tangkapan layar Metode A LK Optical Flow napas normal](img/metode_a_normal.png)

#### Metode B (Pose / MediaPipe `#11` dan `#12`), Napas Normal (`15,4 bpm` vs Mentah `14,6 bpm`, Peak Mentah `22,2`)
![Tangkapan layar Metode B MediaPipe Pose napas normal](img/metode_b_normal.png)

#### Metode A (Klasik / LK Optical Flow), Napas Cepat (`23,8 bpm` vs Manual `24`, Galat `0,2 bpm`)
![Tangkapan layar Metode A LK Optical Flow napas cepat](img/metode_a_cepat.png)

### Analisis Hasil Uji

1. **Performa Metode A di ketiga kecepatan**: Ketika kotak ROI dipasang pas di area bahu dan tepi baju cukup kontras, titik-titik optical flow mampu mengikuti gerak naik-turun bahu dengan sangat halus. Terlihat dari nilai SNR yang tinggi (`249,0x` saat pelan, `694,2x` saat normal) dan galat yang kecil saat napas cepat (`23,8` dibanding manual `24`, selisih `0,2 bpm`). Selisih tipis `0,8-0,9 bpm` pada uji pelan (`11` vs `10,2`) dan normal (`16` vs `15,1`) wajar terjadi karena hitungan manual 1 menit menangkap napas awal dan akhir di batas 60 detik, sedangkan aplikasi membaca jendela 30 detik terakhir yang dekat dengan tempo pemandu (`10` dan `15 bpm`).
2. **Performa Metode B pada napas normal vs cepat**: Pada napas normal, Metode B menghasilkan galat kecil (`15,4` dibanding manual `16`, galat `0,6 bpm`). Namun saat napas cepat yang gerakannya lebih pendek (`22 bpm`), posisi landmark dari model *lite* lebih bergetar tiap frame (terlihat dari garis putus-putus oranye yang cukup bergerigi), sehingga puncak FFT bergeser lebih rendah ke `18,3-18,7 bpm`. Menariknya, pembacaan `Peak` setelah filter sebenarnya sudah dekat dengan manual (`22,2 bpm`), sementara `Peak mentah` meleset ke `28,6 bpm`.
3. **Dampak preprocessing di uji webcam langsung**: Selain memperhalus bentuk kurva (dari oranye mentah ke biru cyan), preprocessing memperbaiki estimasi Metode B Normal dari `14,6 bpm` menjadi `15,4 bpm` dan menekan kesalahan hitung puncak mentah di hampir semua skenario (Metode A Pelan dari `14,6` ke `10,2`, Metode B Normal dari `22,2` ke `16,2`, Metode B Cepat dari `28,6` ke `22,2`).

---

## 6. Perbandingan Metode dan Kesimpulan

| Aspek | Metode A (Klasik / LK Optical Flow) | Metode B (Pose / MediaPipe `#11` dan `#12`) |
|---|---|---|
| **Akurasi Uji Mandiri (MAE)** | Lebih akurat (**`0,63 bpm`**) dan konsisten dari pelan sampai cepat. | Akurat di pelan-normal (`0,6-1,2 bpm`), tetapi galat membesar saat napas cepat (`MAE 1,83 bpm`). |
| **Kualitas Sinyal (SNR)** | Tinggi (`13,2x-694,2x`) dengan kurva yang lebih halus. | Lebih rendah (`19,2x-28,1x`) karena ada getaran kecil antar-frame dari model *lite*. |
| **Kecepatan (FPS)** | Lebih ringan (**25-28 FPS**) karena hanya menghitung di dalam kotak ROI. | Sedikit lebih berat (**18-22 FPS**) karena inferensi model pose setiap frame. |
| **Kepraktisan Pemakaian** | Perlu menempatkan ROI di tepi bahu yang cukup kontras agar titik sudut muncul. | Lebih praktis karena bahu `#11` dan `#12` langsung terdeteksi otomatis, tetap jalan di baju polos. |
| **Ketahanan terhadap Pergeseran** | `cumsum(delta-y)` bisa membawa drift jika badan bergeser atau ada latar bergerak di ROI. | Menggunakan posisi absolut yang dinormalisasi lebar bahu EMA, lebih tahan perubahan jarak kamera. |

**Kesimpulan:**
- Dari data uji 1 menit, **Metode A (Lucas-Kanade Optical Flow + CLAHE + Forward-Backward check)** memberikan hasil terbaik secara akurasi (**MAE `0,63 bpm`**), SNR tertinggi (`694,2x`), dan FPS paling tinggi (`25-28 FPS`) selama posisi duduk tenang dan ROI berada tepat di bahu.
- **Metode B (MediaPipe Pose)** tetap unggul dari sisi kemudahan pakai karena tidak perlu mengatur ROI manual dan sudah cukup akurat pada ritme napas normal (`galat 0,6 bpm`).
- Tahapan preprocessing **Time-Binning 10 Hz, Spike Clamping MAD, Linear Detrend, Zero-Phase Band-pass `0,1-0,7 Hz`, Centered Moving Average `0,5 s`, serta Quality Gate dan Median 5x** terbukti membantu meredam getaran sinyal mentah (terutama pada Metode B) dan mencegah kesalahan pembacaan puncak napas.

---

## 7. Keterbatasan dan Privasi

- **Privasi**: Seluruh pemrosesan OpenCV.js dan MediaPipe berjalan 100% lokal di browser. Video dari webcam tidak disimpan ataupun dikirim ke server mana pun. Tombol unduh PNG/CSV hanya menyimpan gambar grafik dan angka sinyal secara lokal jika diklik pengguna.
- **Keterbatasan**:
  1. Gerakan tubuh yang besar dan berulang (seperti berbicara aktif, menoleh terus, atau menggerakkan tangan di depan bahu) akan menaikkan `motionRatio`, sehingga angka BPM ditahan sementara sampai kembali tenang.
  2. Pada Metode A, baju yang benar-benar polos tanpa kontras tepi di dalam kotak ROI membuat titik sudut lebih sulit dideteksi.
  3. Estimasi awal tetap butuh minimal **15 detik** pertama agar cukup menangkap beberapa siklus napas.

---

## 8. Cara Menjalankan Lokal

```bash
cd 03_respiratory_tracking
python -m http.server 8000 --bind 127.0.0.1
```

Lalu buka `http://127.0.0.1:8000/` di Chrome atau Edge.

---

## 9. Penggunaan AI

- **Dikerjakan sendiri**: Perancangan alur pipeline (pilihan pelacakan bahu Metode A vs B, urutan preprocessing dari time-binning hingga filter band-pass dan estimasi FFT/peak, penentuan parameter), pengambilan data uji mandiri 1 menit, serta analisis perbandingan hasil.
- **Dibantu AI**: Pembuatan tampilan web dan tata letak UI/CSS, integrasi kamera dan library browser (OpenCV.js dan MediaPipe Pose), penggambaran grafik real-time pada canvas, serta proses debugging selama pengembangan.
