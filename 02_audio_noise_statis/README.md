# Tugas 2 — Analisis Sinyal Suara & Noise Statis

Pertemuan 03, IF25-40305 Sistem Teknologi Multimedia.

## Isi Direktori

| Berkas | Keterangan |
|---|---|
| `tugas_audio_noise_statis.ipynb` | Notebook lengkap: akuisisi & metadata, visualisasi 4 dimensi, eksperimen resampling, kesimpulan |
| `tugas_audio_noise_statis.pdf` | Ekspor PDF notebook (cadangan bila GitHub gagal me-render `.ipynb`) |
| `audio_original.wav` | Rekaman asli: pembacaan artikel berita di depan sumber noise statis |
| `audio_downsampled_naive.wav` | Hasil downsampling tanpa filter anti-aliasing (`x[::M]`) |
| `audio_downsampled_clean.wav` | Hasil resampling dengan filter anti-aliasing (`scipy.signal.resample_poly`) |

## Catatan Perangkat & Sumber Noise

> Bagian ini diisi setelah perekaman.

| Item | Keterangan |
|---|---|
| Perangkat perekam | _(diisi)_ |
| Sumber noise statis | _(diisi)_ |
| Jarak ke sumber noise | _(diisi)_ |
| Laju sampel asli | _(diisi)_ |
| Durasi rekaman | _(diisi)_ |
| Teks yang dibacakan | _(diisi)_ |

## Cara Menjalankan

```bash
pip install numpy scipy matplotlib librosa soundfile jupyter
jupyter notebook tugas_audio_noise_statis.ipynb
```
