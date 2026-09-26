# Tugas 2 — Analisis Sinyal Suara & Noise Statis

Pertemuan 03, IF25-40305 Sistem Teknologi Multimedia.

## Isi Direktori

| Berkas | Keterangan |
|---|---|
| `tugas_audio_noise_statis.ipynb` | Notebook lengkap, sudah dieksekusi (40 sel, 11 gambar) |
| `tugas_02_audio_noise_statis_123140033.pdf` | Ekspor PDF notebook, 30 halaman (cadangan bila GitHub gagal me-render `.ipynb`) |
| `audio_original.wav` | Rekaman asli: pembacaan berita di depan sumber derau statis — 48.000 Hz, 638.976 sampel, 13,312 detik |
| `audio_downsampled_naive.wav` | Hasil downsampling ke 11.025 Hz **tanpa** penyaring anti-aliasing — 146.764 sampel |
| `audio_downsampled_clean.wav` | Hasil resampling ke 11.025 Hz **dengan** penyaring anti-aliasing — 146.764 sampel |

## Catatan Perangkat & Sumber Derau

| Item | Keterangan |
|---|---|
| Perangkat perekam | Handphone |
| Sumber derau statis | Kipas Angin |
| Jarak ke sumber derau | 30 CM |
| Laju sampel asli | 48.000 Hz (format WAV, PCM 16 bit) |
| Durasi rekaman | 13,312 detik |
| Teks yang dibacakan | Perkembangan Kecerdasan Buatan saat ini berfokus pada investasi infrastruktur skala besar oleh perusahaan global seperti amazon yang mengalokasikan belanja modal hingga $200 Miliar  |

## Ringkasan Temuan

- **Derau statis** terpusat di frekuensi rendah dengan puncak **117,2 Hz**. Simpangan baku
  pita 60–250 Hz hanya **3,3 dB** sepanjang rekaman, sedangkan pita suara 500 Hz–2 kHz
  mencapai **11,9 dB** — jadi pita derau memang menetap, sedangkan pita suara mengikuti
  aktivitas bicara.
- **Empat dimensi visual**: waveform, spektrum FFT (dBFS), spektrogram STFT, dan
  Mel-spektrogram. Pada Mel-spektrogram, wilayah formant (300 Hz–3,5 kHz) memperoleh
  **48% bin**, dibandingkan hanya 13,3% bila memakai skala linier.
- **Aliasing terbukti** dengan sinyal uji terkontrol: nada 6.500 Hz muncul kembali di
  **4.525 Hz** dan 7.500 Hz muncul di **3.525 Hz**, keduanya tepat sesuai rumus
  pencerminan. Pada rekaman asli selisihnya memuncak **+17,1 dB di 3.106 Hz**.

## Cara Menjalankan

```bash
pip install -r ../requirements.txt
jupyter lab tugas_audio_noise_statis.ipynb
```
