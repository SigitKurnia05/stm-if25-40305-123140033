# IF25-40305 — Sistem Teknologi Multimedia

Repositori tugas mata kuliah **Sistem Teknologi Multimedia** (IF25-40305),
Program Studi Teknik Informatika, Institut Teknologi Sumatera.

| | |
|---|---|
| Nama | Sigit Kurnia Hartawan |
| NIM | 123140033 |
| Dosen Pengampu | Martin C.T. Manullang, S.T., M.T., Ph.D. |

## Daftar Tugas

| Pertemuan | Tugas | Direktori |
|---|---|---|
| 03 | Analisis Sinyal Suara & Noise Statis | [`02_audio_noise_statis/`](02_audio_noise_statis/) |
| 12 | Respiratory Tracking dari Gerak Bahu | [`03_respiratory_tracking/`](03_respiratory_tracking/) |

## Struktur Repositori

```
stm-if25-40305-123140033/
├── README.md
├── requirements.txt                     # Paket Python yang dipakai
├── .gitignore
├── 02_audio_noise_statis/
│   ├── tugas_audio_noise_statis.ipynb
│   ├── tugas_02_audio_noise_statis_123140033.pdf
│   ├── audio_original.wav
│   ├── audio_downsampled_naive.wav
│   ├── audio_downsampled_clean.wav
│   └── README.md
└── 03_respiratory_tracking/
    ├── index.html
    ├── README.md
    ├── css/
    ├── js/
    ├── vendor/
    └── img/
```

## Cara Menjalankan

Lingkungan Python dibuat ulang dari `requirements.txt`, bukan disalin dari komputer
pembuatnya. Jadi siapa pun yang meng-clone repo ini cukup menjalankan:

```bash
python -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate      # Linux / macOS
pip install -r requirements.txt
jupyter lab
```

Setelah itu buka `02_audio_noise_statis/tugas_audio_noise_statis.ipynb` dan jalankan
seluruh sel dari awal (*Run All*).

Tugas 3 tidak butuh instalasi Python karena berjalan di browser. Versi online-nya bisa dibuka di
https://sigitkurnia05.github.io/stm-if25-40305-123140033/03_respiratory_tracking/, dan cara
menjalankannya di lokal ada di [`03_respiratory_tracking/README.md`](03_respiratory_tracking/README.md).
