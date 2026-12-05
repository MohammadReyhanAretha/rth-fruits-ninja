# 🍉 rth. Fruits Ninja

Game arcade **Fruit Ninja** berbasis web dengan pelacakan tangan real-time menggunakan **MediaPipe Hands** — mendukung **PC (Webcam / Mouse)** dan **Mobile (Kamera Depan / Multi-Touch)**.

## ✨ Fitur Utama
- **MediaPipe Hand Tracking (100% Lokal)**: Deteksi hingga 2 tangan secara real-time tanpa bergantung pada unduhan model eksternal saat bermain.
- **Mode Classic**: 3 nyawa (`✕ ✕ ✕`), gelombang buah yang semakin cepat, bom berpercikan api, bonus **Combo** (3+ buah sekaligus), **Kritikal (+10)**, dan **Buah Naga Emas (+5)**.
- **Dukungan PC & Mobile**: Kanvas responsif `100dvh`, ukuran buah adaptif, dukungan multi-sentuh, serta *mirroring* kamera depan.
- **Audio Prosedural (Web Audio API)**: Efek tebasan katana, cipratan buah, combo pentatonik, ledakan bom, dan gong dojo tanpa file audio eksternal.

## 🚀 Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

## 🌐 Deploy ke Netlify

Proyek ini sudah dilengkapi konfigurasi [`netlify.toml`](./netlify.toml):
- Build command: `npm run build`
- Publish directory: `dist`

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/MohammadReyhanAretha/rth-fruits-ninja)
