# ShawtLive

Aplikasi siaran radio (*broadcast*) berbasis web yang dirancang **mobile-first** dengan tema gelap. Cukup buka di browser—atau instal sebagai **PWA**—untuk mengudara ke server Icecast, SHOUTcast, Radio.co, maupun WebRTC WHIP lengkap dengan pengolahan audio DSP, perekaman lokal, dan jalur ganda Cloudflare Worker.

- **Versi saat ini:** `1.0.4`
- **Kompatibilitas Worker:** `1.4`
- **Developer:** [AI Projek](https://www.aiprojek01.my.id/)
- **Lisensi:** [GNU GPLv3](https://www.gnu.org/licenses/gpl-3.0.html)

---

## Fitur Utama

### Koneksi & Protokol
- Mendukung server **Icecast**, **SHOUTcast v1/v2**, **Radio.co**, dan **WebRTC WHIP** (latensi rendah, langsung dari browser tanpa relay, termasuk header ICE dan server TURN kustom opsional).
- Sambung ulang otomatis (*auto-reconnect*), profil multi-server, info stream, serta pengambilan statistik pendengar (termasuk URL/mountpoint kustom).

### Jalur Ganda Cloudflare Worker
Karena browser tidak dapat membuka koneksi TCP mentah ke server radio tradisional, ShawtLive menyediakan dua jalur relay:
- **Jalur 1 (Utama / Developer):** Siap pakai langsung oleh pengguna tanpa konfigurasi. Secara bawaan dikunci ke profil aman (**MP3 Mono 44.1 kHz CBR, 32–64 kbps, maks. 20 slot**) agar stabil di Cloudflare Workers Free Tier. Server menerbitkan tiket HMAC sementara (`/api/relay/dev-ticket`) sehingga token rahasia Worker tidak pernah dikirim ke browser. Jika `DEV_WORKER_URL` belum diisi, jalur ini otomatis menggunakan relay WebSocket bawaan server (`/ws/relay`).
- **Jalur 2 (Cadangan Pribadi):** Pengguna dapat membuat Cloudflare Worker sendiri langsung dari **Dashboard Cloudflare (GUI)** tanpa perlu terminal atau CLI. Panduan langkah demi langkah dan tombol salin kode siap pakai tersedia di dalam aplikasi pada menu **Koneksi → Jalur**, lengkap dengan *auto-failover* saat Jalur 1 penuh.

### Audio & Pengolahan DSP
- Input ganda (perangkat utama + perangkat kedua / web deck), pemrosesan audio lewat **Web Audio API (`AudioWorklet`)**, dan resampler kubik Hermite *anti-aliasing*.
- **Talkover / Auto-Ducking** (meredam musik & soundboard secara halus saat penyiar berbicara) dan mode **Push-to-Talk (PTT)** (tahan tombol di konsol atau tombol `Spasi`).
- **Soundboard / Jingle Pad mini** (6 pad audio lokal tersimpan di browser dengan pengatur volume master, panel penuh di tab Audio, serta bilah mini lipat di konsol siaran).
- **Antrean Putar (Playlist) Web Deck** (pilih banyak file audio sekaligus, atur urutan, lanjut/sebelumnya, putar otomatis berurutan, ulangi antrean, dan kirim judul lagu otomatis saat trek berganti).
- Encoder **MP3** berjalan di **Web Worker** (`@breezystack/lamejs`) agar antarmuka tetap responsif. Transcoding **FFmpeg** (MP3, OGG, Opus, AAC, FLAC) juga tersedia pada relay bawaan server ketika profil terkunci dinonaktifkan.
- Rantai DSP lengkap: *noise gate* (sebelum EQ & kompresor), *high-pass filter*, EQ 10 pita (termasuk **simpan & hapus preset EQ kustom**), kompresor, *limiter*, dan VU meter.

### Perekaman & Penyimpanan Lokal
- Rekam siaran langsung ke perangkat dalam format **WAV**, **MP3**, atau **WebM Opus** dengan pemisahan file otomatis tanpa jeda.
- **Simpan bertahap (*chunked*) & pemulihan draf:** Potongan rekaman ditulis berkala ke IndexedDB agar tetap dapat dipulihkan jika tab tertutup mendadak atau browser *crash*.
- Seluruh rekaman, soundboard, dan konfigurasi disimpan secara lokal di **IndexedDB** menggunakan **Dexie.js** (tanpa batas 5 MB seperti `localStorage`), dilengkapi bar kapasitas penyimpanan, tombol opsional **lindungi dari hapus otomatis** (`navigator.storage.persist()`), ubah nama file langsung, serta tombol **Hapus semua** dengan konfirmasi.

### Judul Lagu, MIDI, TLS, Keamanan Sesi & Pintasan
- Pembaruan judul lagu secara manual, berkala, dari Web Deck, atau dari URL eksternal lengkap dengan riwayat lagu dan prefiks/sufiks.
- Otomasi deteksi sinyal/senyap (*signal/silence automation*).
- **Perlindungan sesi siaran:** peringatan sebelum menutup/muat ulang tab saat siaran atau merekam, pencegahan *pull-to-refresh* tak sengaja, metadata layar kunci (*MediaSession*), serta deteksi tab duplikat (`BroadcastChannel`).
- **Panduan cepat 3 langkah** di awal untuk pengguna baru (dapat ditutup kapan saja).
- Dukungan kontroler **MIDI** (termasuk mode tahan/*hold* untuk *mute*).
- Pengaturan sertifikat **TLS/CA** kustom dan pintasan keyboard (`Alt+Shift+B` siaran, `Alt+Shift+R` rekam, `Alt+Shift+M` mute, tahan `Spasi` saat Push-to-Talk aktif).
- Pengaturan privasi telemetri pada tab **Tentang** untuk memilih apakah nama profil radio aktif ikut disertakan.

### PWA Offline Penuh & Pembaruan Aman
- Dapat diinstal di ponsel maupun desktop (dilengkapi tombol instal di dalam aplikasi dan panduan untuk Safari iOS).
- Seluruh aset aplikasi dan font dibundel secara lokal tanpa CDN eksternal, sehingga aplikasi tetap dapat dibuka penuh saat offline.
- **Pembaruan aman tanpa memutus siaran:** versi baru tidak langsung memuat ulang halaman; pengguna diberi banner pembaruan yang otomatis ditunda selama siaran atau rekaman berlangsung.

### Ekspor & Impor Konfigurasi Lengkap
- Mendukung format **JSON** dan **`.buttrc`** yang menyimpan seluruh aspek aplikasi secara utuh: Worker pribadi Jalur 2, daftar server (termasuk WHIP & TURN), info stream, lagu & stream, audio/encoding (termasuk Talkover/PTT/soundboard), DSP (termasuk preset EQ kustom), rekaman, MIDI, TLS, dan tampilan.
- File `.buttrc` tetap kompatibel dengan format konfigurasi BUTT desktop (bagian khusus ShawtLive diabaikan secara aman oleh aplikasi desktop).
- Kata sandi dan token disembunyikan secara bawaan saat ekspor; jika disertakan, tersedia opsi **enkripsi frasa sandi AES-256-GCM (PBKDF2-SHA256)** menjadi file **`.shawtlive.enc`** yang dapat dibuka langsung saat impor.

---

## Teknologi yang Digunakan

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `vite-plugin-pwa`, **Dexie.js** (IndexedDB)
- **Audio & Encoding:** Web Audio API (`AudioWorklet`), WebRTC WHIP, `@breezystack/lamejs` (Web Worker)
- **Backend & Relay:** Node.js, Express 4, `ws`, Cloudflare Workers (`cloudflare-worker/worker.js`)

---

## Menjalankan secara Lokal

### Prasyarat
- **Node.js 22+** dan **npm**
- *(Opsional)* **FFmpeg** jika ingin mengaktifkan transcoding multi-codec pada relay bawaan server (`DEV_WORKER_LOCKED=false`).

### Langkah Instalasi

```bash
# 1. Instal dependensi
npm install

# 2. Salin file contoh environment (opsional untuk uji lokal)
cp .env.example .env

# 3. Jalankan server pengembangan (port 3000)
npm run dev
```

Aplikasi akan berjalan di `http://localhost:3000`. Jika `DEV_WORKER_URL` dibiarkan kosong, ShawtLive otomatis menggunakan relay WebSocket bawaan server.

### Perintah Lainnya

```bash
# Membangun aplikasi untuk produksi
npm run build

# Menjalankan server produksi (setelah npm run build)
npm start

# Memeriksa tipe TypeScript
npm run lint
```

---

## Variabel Lingkungan & Deploy Worker

Konfigurasi utama diletakkan pada `.env` (lihat [`.env.example`](./.env.example)):

| Variabel | Default | Fungsi Singkat |
| --- | --- | --- |
| `APP_URL` | *(otomatis)* | URL publik aplikasi (otomatis dianggap *origin* tepercaya). |
| `DEV_WORKER_URL` | *(kosong)* | URL Cloudflare Worker Jalur 1 utama (`https://...workers.dev`). |
| `DEV_WORKER_TOKEN` | *(kosong)* | Harus sama dengan secret `RELAY_TOKEN` di Worker Jalur 1 utama. |
| `DEV_WORKER_LABEL` | `Jalur Utama` | Label tampilan Worker Jalur 1 utama di antarmuka pengguna. |
| `DEV_WORKER_2_URL` | *(kosong)* | *(Opsional)* URL Cloudflare Worker Jalur 1 kedua (cadangan bawaan otomatis saat Worker pertama penuh/down). |
| `DEV_WORKER_2_TOKEN` | *(kosong)* | *(Opsional)* Harus sama dengan secret `RELAY_TOKEN` di Worker Jalur 1 kedua (diisi terpisah agar kunci tidak tercampur). |
| `DEV_WORKER_2_LABEL` | `Jalur Utama 2` | Label tampilan Worker Jalur 1 kedua di antarmuka pengguna. |
| `DEV_WORKER_MAX_SLOTS` | `20` | Batas slot maksimal untuk relay bawaan server. |
| `DEV_WORKER_MAX_PER_IP` | `3` | Batas koneksi bersamaan per alamat IP. |
| `DEV_WORKER_LOCKED` | `true` | Mengunci profil aman 32–64 kbps Mono pada Jalur 1. |
| `DISABLE_BUILTIN_RELAY` | `false` | Menutup `/ws/relay` bawaan ketika `DEV_WORKER_URL` aktif. |
| `ALLOWED_ORIGINS` | *(kosong)* | Daftar domain tambahan yang diizinkan (pisahkan dengan koma). |

Untuk panduan lengkap deploy dan pembaruan **Cloudflare Worker Jalur 1** (lewat Dashboard GUI maupun Wrangler), rincian keamanan, batas Free Tier, dan daftar kode error relay, baca **[`DEVELOPER_GUIDE.md`](./DEVELOPER_GUIDE.md)**.

Untuk mengaktifkan sistem **telemetri anonim & form Kirim Pesan** (2 lapis Cloudflare Worker → Google Apps Script → Google Sheets, termasuk nama profil radio aktif saja), baca **[`TELEMETRY_GUIDE.md`](./TELEMETRY_GUIDE.md)**.

---

## Struktur Proyek

```text
.
├── cloudflare-worker/   # Worker relay audio (worker.js) & Worker proxy telemetri (telemetry-worker.js)
├── functions/           # Cloudflare Pages Function (/api/register) untuk proxy telemetri Layer 1
├── public/              # Ikon PWA, favicon, dan aset statis
├── src/
│   ├── audio/           # AudioWorklet processor, DSP, encoder Web Worker, WHIP
│   ├── components/      # Antarmuka tab (Koneksi, Jalur, Audio, DSP, Rekam, Lainnya, Tentang)
│   ├── data/            # Metadata aplikasi, versi, tautan, dan catatan rilis (appInfo.ts)
│   ├── hooks/           # Custom React hooks (termasuk instalasi PWA)
│   ├── server/          # Helper protokol ICY, validasi keamanan server, & validasi telemetri
│   ├── types/           # Definisi tipe TypeScript konfigurasi & state
│   └── utils/           # Utilitas ekspor/impor konfigurasi, database lokal Dexie.js, & telemetri
├── server.ts            # Server Express + relay WebSocket bawaan + endpoint /api/register
├── vite.config.ts       # Konfigurasi Vite & PWA offline precaching
├── DEVELOPER_GUIDE.md   # Panduan teknis pengelola relay & deploy Jalur 1
├── TELEMETRY_GUIDE.md   # Panduan setup telemetri anonim & form feedback (2 lapis)
├── LICENSE              # Salinan teks lisensi GNU GPLv3
└── README.md            # Dokumen ini
```

---

## Standar Pemversian

Setiap rilis ShawtLive mengikuti **[Semantic Versioning 2.0.0](https://semver.org/)** dengan format:

```text
MAJOR.MINOR.PATCH[-prerelease]
```

| Bagian | Contoh | Kapan Dinaikkan |
| --- | --- | --- |
| **`MAJOR`** | `2.0.0` | Perubahan besar yang tidak kompatibel ke belakang, misalnya perubahan protokol relay/Worker atau struktur konfigurasi lama. |
| **`MINOR`** | `1.1.0` | Penambahan fitur baru yang tetap kompatibel dengan konfigurasi dan Worker sebelumnya, lalu reset `PATCH` ke `0`. |
| **`PATCH`** | `1.0.1` | Perbaikan bug, pengerasan keamanan, peningkatan audio/performa, atau pembaruan panduan tanpa mengubah kompatibilitas. |
| **Pra-rilis** *(opsional)* | `1.1.0-alpha.1`<br>`1.1.0-beta.1`<br>`1.1.0-rc.1` | Akhiran `-alpha.N` (uji internal), `-beta.N` (uji terbatas), atau `-rc.N` (kandidat final) sebelum rilis stabil. |

### Kompatibilitas Cloudflare Worker
Pembaruan yang mengubah skrip `cloudflare-worker/worker.js` selalu diberi penanda **`workerUpdated: true`** pada catatan rilis (dan menaikkan `WORKER_COMPAT_VERSION` bila diperlukan) agar pengelola Jalur 1 maupun pengguna Jalur 2 tahu kapan perlu melakukan deploy ulang Worker.

### Daftar Periksa Singkat Saat Rilis
1. Perbarui field `version` di `package.json`.
2. Perbarui `APP_VERSION`, `APP_RELEASE_DATE`, dan tambahkan entri baru di urutan paling atas `RELEASE_NOTES` pada `src/data/appInfo.ts`.
3. Perbarui info versi di bagian atas `README.md`.
4. Jika `cloudflare-worker/worker.js` berubah, set `workerUpdated: true` pada entri rilis dan sesuaikan `WORKER_COMPAT_VERSION` bila perlu.
5. Untuk mengaktifkan tautan **GitHub** atau **Telegram** pada halaman **Tentang**, perbarui `url` dan `handle`, lalu ubah `draft: false` di `src/data/appInfo.ts`.

---

## Tautan & Dukungan

- **Developer:** [AI Projek — www.aiprojek01.my.id](https://www.aiprojek01.my.id/)
- **Donasi:** [Dukung pengembangan via Lynk.id](https://lynk.id/aiprojek/s/bvBJvdA)
- **Repositori GitHub:** [github.com/aiprojek/shawtlive](https://github.com/aiprojek/shawtlive)
- **Telegram:** [t.me/aiprojek_community/32](https://t.me/aiprojek_community/32)

---

## Lisensi & Catatan

ShawtLive dirilis sebagai perangkat lunak bebas di bawah lisensi **[GNU General Public License v3.0 (GNU GPLv3)](./LICENSE)**. Anda bebas menggunakan, mempelajari, memodifikasi, dan membagikan kembali aplikasi ini sesuai ketentuan lisensi tersebut.

ShawtLive dikembangkan secara independen oleh AI Projek, terinspirasi dari proyek open-source BUTT (*Broadcast Using This Tool*), dan tidak berafiliasi langsung dengan pengembang BUTT.
