# Panduan Developer — ShawtLive Relay & Jalur 1

Dokumen ini khusus untuk pengelola/developer ShawtLive (tidak ditampilkan di antarmuka pengguna). Antarmuka pengguna di menu **Koneksi → Jalur** hanya menampilkan panduan singkat berbasis Dashboard Cloudflare untuk membuat dan memperbarui **Jalur 2 (Cadangan Pribadi)**.

---

## 1. Ringkasan Arsitektur Jalur

Browser tidak dapat membuka koneksi TCP mentah ke server Icecast/SHOUTcast/Radio.co. ShawtLive menyediakan tiga cara pengiriman audio:

1. **Jalur 1 (Utama / Milik Developer)** — dipakai bersama oleh semua pengguna tanpa konfigurasi.
   - Jika `DEV_WORKER_URL` (dan opsional `DEV_WORKER_2_URL`) diisi, traffic audio diteruskan langsung dari browser ke Cloudflare Worker milik Anda menggunakan tiket HMAC sementara (`/api/relay/dev-ticket`, dibatasi 20 permintaan/menit per IP). Token asli (`DEV_WORKER_TOKEN` / `DEV_WORKER_2_TOKEN`) tidak pernah dikirim ke browser. Jika Worker pertama penuh atau tidak merespons, aplikasi otomatis mencoba Worker kedua sebelum beralih ke Jalur 2 pribadi pengguna.
   - Jika keduanya kosong, ShawtLive otomatis memakai relay WebSocket bawaan server Node.js (`server.ts` di endpoint `/ws/relay`) — tidak berlaku pada hosting statis murni tanpa server Node.js.
   - Jika Worker sudah diisi dan Anda ingin menutup `/ws/relay` bawaan agar semua traffic publik melewati Cloudflare Worker, set `DISABLE_BUILTIN_RELAY=true`.
2. **Jalur 2 (Cadangan Pribadi / Milik Pengguna)** — pengguna membuat Cloudflare Worker sendiri lewat Dashboard GUI.
3. **WebRTC WHIP (Langsung)** — jika server tujuan mendukung RFC 9725 WHIP, audio Opus dikirim langsung dari browser tanpa relay (mendukung header `Link: rel="ice-server"` serta server TURN kustom opsional per profil).

---

## 2. Profil Aman Bawaan Jalur 1 (20 Slot)

Secara bawaan, Jalur 1 dikunci agar tetap aman dan ringan di Cloudflare Workers Free Tier maupun server tunggal. Validasi dilakukan di **browser, server (`server.ts`), dan Cloudflare Worker (`cloudflare-worker/worker.js`)** secara independen.

| Parameter | Jalur 1 (Terkunci / Default) | Jalur 2 / Mode Bebas |
| --- | --- | --- |
| Maksimal slot | `20` (per isolate di CF Worker, total di relay bawaan) | `3` (salinan pribadi user) |
| Maksimal koneksi bersamaan per IP | `3` (`MAX_CONNECTIONS_PER_IP` / `DEV_WORKER_MAX_PER_IP`) | `3` (bawaan, dapat diubah via env) |
| Mesin encoding | `client-mp3` (Web Worker browser, tanpa FFmpeg) | `client-mp3` atau `server-ffmpeg` (relay bawaan saat tidak dikunci) |
| Codec | `mp3` | `mp3`, `ogg`, `opus`, `aac`, `flac` (via FFmpeg; FLAC memakai kontainer `application/ogg` / `-f ogg`, Opus meneruskan `-cutoff`, dan HE-AAC otomatis jatuh balik ke `aac_low` jika `libfdk_aac` tidak tersedia) |
| Bitrate | `32, 40, 48, 56, 64 kbps` (default `64 kbps`) | `32–320 kbps` |
| Mode bitrate | `cbr` | `cbr` / `vbr` / `abr` |
| Sample rate | `44100 Hz` | `22050–48000 Hz` |
| Kanal | `1` (Mono) | `1` (Mono) / `2` (Stereo) |
| Buffer AudioWorklet | `4096` sampel (~92,9 ms) | `256–4096` sampel |
| Batching WebSocket | `250 ms` (~4 frame/detik) | `80 ms` |
| Interval ping heartbeat | `15.000 ms` | `5.000 ms` |
| Batas waktu idle / handshake / heartbeat | Idle `15 dtk` · Handshake `10 dtk` · Heartbeat `60 dtk` | Sama (`15 dtk` / `10 dtk` / `60 dtk`) |
| Batas pesan kontrol teks | `32 KB` / pesan, maks `30` pesan / `5 dtk` | Sama |
| Batas antrean per slot | `65.536` byte (64 KB; macet ≥ 15 dtk → `UPSTREAM_SLOW`) | `131.072` byte (128 KB) |
| Batas ukuran 1 frame biner | `32.768` byte (32 KB → `FRAME_TOO_LARGE`) | `32.768` byte (`65.536` byte untuk `server-ffmpeg` saat relay bawaan tidak dikunci) |
| Batas laju data (window 5 dtk, 2x berturut-turut → `RATE_LIMIT`) | `14.336` byte/dtk & `20` fps | `96.000` byte/dtk & `80` fps (`240.000` byte/dtk untuk `server-ffmpeg` tidak dikunci) |

> Pengaturan pribadi pengguna (misalnya 128 kbps Stereo) tetap tersimpan di IndexedDB (Dexie.js) dan tidak ditimpa saat memakai Jalur 1—hanya parameter kirim efektifnya yang dipetakan ke profil aman. Saat berpindah ke Jalur 2 atau WHIP, setelan pribadi otomatis aktif kembali.

---

## 3. Perlindungan Keamanan Bawaan (Server & Worker)

Pastikan Anda selalu memakai versi terbaru `cloudflare-worker/worker.js` agar perlindungan berikut aktif di Jalur 1 maupun Jalur 2:

- **Blokir tujuan jaringan internal & port sensitif:** Server dan Worker menolak alamat lokal/privat/metadata cloud, titik di akhir domain, format IPv4 tersamar (desimal murni, hex, oktal, singkat seperti `127.1`), variasi IPv6 khusus/terpetakan, serta port layanan sensitif (seperti `22`, `23`, `25`, `110`, `143`, `445`, `465`, `587`, `3306`, `3389`, `5432`, `6379`, `9200`, `11211`, `27017`). Untuk SHOUTcast, port sumber (`port + 1`) juga diverifikasi agar `≤ 65535` dan bukan port terblokir.
- **Domain publik aman:** Validasi IPv6 di Worker hanya dijalankan bila alamat mengandung `:`, sehingga domain publik berawalan `fc`, `fd`, atau `fe8`–`feb` (seperti `fcradio.com` atau `febri.fm`) tetap diizinkan. Alamat IPv6 publik otomatis dibungkus `[...]` saat membentuk URL.
- **Pemeriksaan asal permintaan (`Origin`):**
  - Di **server ShawtLive**, `POST /api/*`, `POST /api/relay/dev-ticket`, dan upgrade WebSocket `/ws/relay` menolak permintaan dari `Origin` luar dengan HTTP `403`. Di mode produksi (`NODE_ENV=production`), header `Origin` atau `Sec-Fetch-Site: same-origin` diwajibkan untuk penerbitan tiket dan `/ws/relay`.
  - Di **Cloudflare Worker**, jika `ALLOWED_ORIGINS` diisi, endpoint `/ws` dan `/metadata` menolak permintaan dari `Origin` lain (atau tanpa `Origin`) dengan HTTP `403`.
- **Pembatasan sumber daya:** Batas koneksi per IP, batas pesan kontrol teks (`32 KB` / `30` pesan per `5 dtk`), batas pembaruan judul lagu via WebSocket (`20` pesan/menit per sesi, maks. `300` karakter), pembatas laju tiket (`20/menit` per IP), peta rate-limit terbatas (`10.000` entri), timeout baca handshake (`10 dtk`), timeout metadata (`6 dtk`), batas sertifikat CA kustom (`32 KB`), serta penghentian paksa FFmpeg (`SIGKILL` setelah `2 dtk`). Jika `RELAY_TOKEN` kosong, `/health` tetap berjalan untuk kompatibilitas Jalur 2 tetapi menyertakan peringatan `requiresAuth: false`.

---

## 4. Perbedaan File `worker.js` Asli vs Salinan End User

- **File asli (`cloudflare-worker/worker.js`)** bersifat *fail-safe* untuk Jalur 1:
  - `DEFAULT_LOCKED_PROFILE = true`
  - `DEFAULT_MAX_CONNECTIONS = 20`
  - `DEFAULT_WORKER_LABEL = 'Jalur Utama'`
- **Tombol *Salin Kode Siap Pakai* / *Unduh File* di UI** (`src/components/RelayTab.tsx`) otomatis mengganti 3 konstanta tersebut pada salinan user menjadi `false`, `3`, dan `'Jalur Pribadi Saya'` sehingga end user cukup salin-tempel tanpa perlu mengatur variabel environment di Cloudflare.
  - Jangan ubah 3 baris konstanta tersebut di `cloudflare-worker/worker.js` agar penggantian otomatis di UI tetap bekerja.
- Untuk Jalur 1, **selalu** gunakan file asli `cloudflare-worker/worker.js` (bukan salinan dari UI), dan tetap disarankan mengatur `Variables and Secrets` secara eksplisit.

---

## 5. Cara Deploy & Memperbarui Cloudflare Worker Jalur 1

### Opsi A — Lewat Dashboard Cloudflare (GUI, Tanpa Wrangler)

1. Buka [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** (atau **Compute (Workers) → Workers & Pages**).
2. Klik **Create** → **Start with Hello World!** → beri nama Worker (misalnya `shawtlive-relay-main`) → klik **Deploy**.
3. Klik **Edit code**, hapus seluruh isi contoh, tempel seluruh isi file **`cloudflare-worker/worker.js`**, lalu klik **Deploy**.
4. Kembali ke halaman Worker → tab **Settings** → **Variables and Secrets** → **Add**:
   - **Wajib (Secret):**
     - `RELAY_TOKEN` (`Secret`) — buat token acak panjang, misalnya via `openssl rand -base64 24`.
   - **Disarankan (Text):**
     - `WORKER_LABEL` = `Jalur Utama` (atau nama merek/server Anda)
     - `MAX_CONNECTIONS` = `20`
     - `MAX_CONNECTIONS_PER_IP` = `3` *(opsional; bawaan `3`, mencegah satu IP menghabiskan seluruh slot)*
     - `LOCKED_PROFILE` = `true`
     - `MAX_PENDING_BYTES` = `65536`
     - `ALLOWED_ORIGINS` = `https://domain-aplikasi-anda.com` *(sangat disarankan untuk produksi; pisahkan dengan koma jika lebih dari satu; kosongkan hanya untuk pengujian/mengizinkan semua origin)*
5. Klik **Deploy** untuk menyimpan perubahan.
6. Catat URL Worker Anda (contoh: `https://shawtlive-relay-main.subdomain.workers.dev`).

> **Cara memperbarui Worker yang sudah terpasang:** Cukup buka Worker Jalur 1 Anda → klik **Edit code** → ganti seluruh isi file dengan versi terbaru **`cloudflare-worker/worker.js`** → klik **Deploy**. Semua `Variables and Secrets` yang sudah diatur tetap tersimpan; Anda hanya perlu menambahkan `MAX_CONNECTIONS_PER_IP` atau `ALLOWED_ORIGINS` bila ingin menyesuaikannya.

### Opsi B — Lewat Wrangler CLI

Pastikan berada di folder `cloudflare-worker/`:

```bash
npx wrangler login
npx wrangler secret put RELAY_TOKEN
npx wrangler deploy
```

File `cloudflare-worker/wrangler.toml` sudah membawa nilai default aman (`MAX_CONNECTIONS = "20"`, `MAX_CONNECTIONS_PER_IP = "3"`, `LOCKED_PROFILE = "true"`, `MAX_PENDING_BYTES = "65536"`). Jalankan kembali `npx wrangler deploy` kapan pun ada pembaruan pada `worker.js`.

---

## 6. Menghubungkan Worker ke Server ShawtLive

Atur variabel berikut pada panel **Secrets / Environment Variables** tempat aplikasi ShawtLive dijalankan (lihat juga `.env.example`):

| Variabel | Wajib | Default | Keterangan |
| --- | --- | --- | --- |
| `APP_URL` | Disarankan | *(otomatis di host)* | URL publik aplikasi; host-nya otomatis dianggap origin tepercaya. |
| `DEV_WORKER_URL` | Opsional | *(kosong)* | URL Worker Jalur 1 utama (`https://...workers.dev`). Jika kosong (bersama Worker 2), memakai relay bawaan server. |
| `DEV_WORKER_TOKEN` | Opsional (wajib jika Worker 1 punya `RELAY_TOKEN`) | *(kosong)* | Harus sama persis dengan Secret `RELAY_TOKEN` di Worker 1. Dipakai untuk menandatangani tiket HMAC sementara di backend. |
| `DEV_WORKER_LABEL` | Opsional | `Jalur Utama` | Nama label Worker 1 yang tampil di UI pengguna. |
| `DEV_WORKER_2_URL` | Opsional | *(kosong)* | URL Worker Jalur 1 kedua (cadangan bawaan otomatis saat Worker 1 penuh atau tidak merespons). |
| `DEV_WORKER_2_TOKEN` | Opsional (wajib jika Worker 2 punya `RELAY_TOKEN`) | *(kosong)* | Harus sama persis dengan Secret `RELAY_TOKEN` di Worker 2 (terpisah dari Worker 1; salin nilai yang sama bila memakai token serupa). |
| `DEV_WORKER_2_LABEL` | Opsional | `Jalur Utama 2` | Nama label Worker 2 yang tampil di daftar Jalur 1. |
| `DEV_WORKER_MAX_SLOTS` | Opsional | `20` | Batas slot maksimal untuk relay bawaan server (dan fallback tampilan). |
| `DEV_WORKER_MAX_PER_IP` | Opsional | `3` | Batas koneksi WebSocket bersamaan per alamat IP pada relay bawaan server (`/ws/relay`). |
| `DEV_WORKER_LOCKED` | Opsional | `true` | Mengunci profil aman 32–64 kbps Mono pada Jalur 1 (UI + server). |
| `DISABLE_BUILTIN_RELAY` | Opsional | `false` | Set `true` untuk menutup endpoint `/ws/relay` bawaan ketika `DEV_WORKER_URL` sudah aktif (menghindari beban bandwidth di server utama). |
| `ALLOWED_ORIGINS` | Opsional | *(kosong)* | Daftar origin yang diizinkan (dipisahkan koma, contoh `https://app.com,https://www.app.com`) untuk `POST /api/*` dan `/ws/relay`. Jika kosong, hanya host yang sama (`Host` / `X-Forwarded-Host` / `APP_URL`) yang diizinkan. |

> **Penting:** Pastikan nilai `DEV_WORKER_LOCKED` di server ShawtLive **selaras** dengan `LOCKED_PROFILE` di Cloudflare Worker Jalur 1.
> - Jika `DEV_WORKER_LOCKED=false` tetapi Worker masih `LOCKED_PROFILE=true`, Worker akan menolak koneksi di atas 64 kbps/stereo dengan `POLICY_VIOLATION`.
> - Jika Anda memakai **relay bawaan** (tanpa `DEV_WORKER_URL`) dan ingin mengaktifkan transcoding FFmpeg (OGG, Opus, AAC, FLAC), set `DEV_WORKER_LOCKED=false`.

---

## 7. Catatan Batas Cloudflare Workers Free Tier

- **Kuota dasar Free Tier:** 100.000 request/hari, 10 ms CPU time per event/invocation, 128 MB RAM per isolate, dan batas koneksi outbound simultan per request.
- **Penghitung slot & per-IP bersifat *per isolate*:** Variabel `activeSessions` dan `activeByIp` di `worker.js` disimpan di memori isolate, bukan database global. Artinya `MAX_CONNECTIONS = 20` dan `MAX_CONNECTIONS_PER_IP = 3` berlaku **per isolate** (di satu data center Cloudflare bisa saja muncul >1 isolate saat trafik tinggi atau lintas region).
- **Penghitung slot global opsional via Durable Objects (`RELAY_SLOTS`):**
  - `cloudflare-worker/worker.js` sudah menyertakan kelas `RelaySlotCoordinator` lengkap dengan *heartbeat* 45 detik dan masa kedaluwarsa (TTL) 120 detik agar Worker yang mati mendadak tidak membocorkan slot.
  - Tanpa binding `RELAY_SLOTS`, Worker tetap memakai penghitung memori per isolate secara otomatis (tetap aman di Cloudflare Workers Free Tier).
  - Untuk mengaktifkan penghitung slot **global** lintas isolate/region, hapus tanda komentar blok `[[durable_objects.bindings]]` dan `[[migrations]]` di `cloudflare-worker/wrangler.toml`, lalu jalankan `npx wrangler deploy`. Jika Durable Object sementara gagal dijangkau, Worker otomatis jatuh balik ke penghitung per isolate.
  - Untuk Free Tier murni tanpa Durable Objects, 10–15 slot sangat aman; 20 slot dapat dicapai berkat profil terkunci 32–64 kbps Mono, batching 250 ms, dan backpressure 64 KB/slot.

---

## 8. Verifikasi & Kode Error

### Cek cepat setelah deploy

- **Worker:** buka `https://<worker-anda>.workers.dev/health` → pastikan `"ok": true`, `"max": 20`, `"slotScope": "isolate"` (atau `"global-do"` jika `RELAY_SLOTS` aktif), `"requiresAuth": true`, dan `"policy": { "locked": true, ... }`.
- **Server ShawtLive:** buka `GET /api/relay/config` → pastikan `devWorkerConfigured`, `builtinRelayDisabled`, `builtInRelay.max`, `builtInRelay.hasFfmpeg`, `builtInRelay.hasLibfdkAac`, dan `path1Policy.locked` sesuai konfigurasi.
- **Perlindungan Origin:** kirim permintaan uji dengan header `Origin: https://evil.example` ke `POST /api/relay/dev-ticket`, `/ws/relay`, atau `/ws` Worker (bila `ALLOWED_ORIGINS` diset) → pastikan ditolak dengan HTTP `403`.

### Daftar kode error WebSocket relay

| Kode | Penyebab |
| --- | --- |
| `CAPACITY_FULL` | Slot aktif sudah mencapai `MAX_CONNECTIONS` (memicu auto-failover ke Jalur 2 jika diaktifkan user). |
| `IP_LIMIT` | Satu alamat IP sudah membuka koneksi bersamaan mencapai `MAX_CONNECTIONS_PER_IP` / `DEV_WORKER_MAX_PER_IP` (bawaan `3`). |
| `UNAUTHORIZED` | Token/tiket HMAC tidak cocok atau kedaluwarsa. Periksa kesamaan `DEV_WORKER_TOKEN` dan `RELAY_TOKEN`. |
| `POLICY_VIOLATION` | Parameter encoding melanggar profil terkunci (codec ≠ MP3, bitrate di luar 32–64 kbps, stereo, sample rate ≠ 44100 Hz, atau non-CBR). |
| `FRAME_TOO_LARGE` | 1 paket biner audio melebihi batas (32 KB, atau 64 KB untuk `server-ffmpeg` tak terkunci) atau pesan kontrol teks > 32 KB. |
| `RATE_LIMIT` | Laju byte/detik atau frame/detik melewati batas selama 2 jendela 5 detik berturut-turut, atau pesan kontrol teks > 30 pesan dalam 5 detik. |
| `TIMEOUT` | Koneksi WebSocket terbuka > 15 detik tanpa mengirim perintah `connect`. |
| `HEARTBEAT_TIMEOUT` | Tidak ada aktivitas audio/ping selama > 60 detik; koneksi diputus otomatis. |
| `CONNECT_FAILED` | Gagal membuka koneksi atau jabat tangan (> 10 detik) ke server radio tujuan (atau host/port ditolak). |
| `UPSTREAM_SLOW` | Server radio tujuan (Icecast/SHOUTcast) macet/terlalu lambat menerima data selama ≥ 15 detik. |
| `UPSTREAM_CLOSED` | Server radio tujuan memutus koneksi di tengah siaran. |
| `WRITE_FAILED` | Gagal menulis paket audio ke soket server radio tujuan. |

---

## 9. Standar Pemversian & Rilis

ShawtLive mengikuti **Semantic Versioning 2.0.0** (`MAJOR.MINOR.PATCH`, opsional akhiran pra-rilis `-alpha.N`, `-beta.N`, `-rc.N`). Rincian lengkap aturan setiap segmen dan contohnya didokumentasikan di **[`README.md`](./README.md#standar-pemversian)** (tidak ditampilkan di antarmuka pengguna agar tetap ringkas bagi end user).

### Daftar periksa saat merilis versi baru

1. Perbarui `version` di `package.json`.
2. Perbarui `APP_VERSION`, `APP_RELEASE_DATE`, dan tambahkan entri terbaru di urutan paling atas `RELEASE_NOTES` pada `src/data/appInfo.ts`.
3. Perbarui nomor versi di bagian atas `README.md`.
4. Jika `cloudflare-worker/worker.js` ikut berubah, naikkan `WORKER_COMPAT_VERSION` bila perlu dan set `workerUpdated: true` pada entri `RELEASE_NOTES` tersebut agar pengguna Jalur 1/2 tahu perlu deploy ulang Worker.
5. Untuk mengaktifkan tautan **GitHub** atau **Telegram** pada halaman **Tentang**, ganti `url`/`handle` lalu ubah `draft: false` di `src/data/appInfo.ts`.

