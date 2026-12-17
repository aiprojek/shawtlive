# Dokumentasi Sistem Telemetri & Feedback — ShawtLive

Dokumen ini menjelaskan **tujuan & batasan privasi**, **alur kerja di Web, PWA, dan Native (APK/Desktop)**, **arsitektur keamanan 2 lapis**, **peta kecocokan variabel**, **skema Google Sheets (termasuk nama profil radio)**, serta **panduan pengaturan langkah demi langkah** untuk sistem telemetri anonim dan form masukan pengguna (*Bug*, *Saran Fitur*, dan *Pesan*) pada **ShawtLive**.

> **Catatan:** Panduan ini khusus untuk **pemilik/pengelola hosting & rilis aplikasi**. Pengguna akhir tidak perlu mengatur apa pun. Seluruh nilai rahasia (*secret* & URL webhook GAS) disimpan di panel server / Cloudflare / Google Apps Script—**tidak pernah** dimasukkan ke kode aplikasi maupun repositori Git.
>
> **Penting:** Worker telemetri (`cloudflare-worker/telemetry-worker.js`) adalah Worker **terpisah** dari Worker relay audio (`cloudflare-worker/worker.js`). Jangan menimpa Worker relay audio Anda dengan skrip ini.

---

## 1. Tujuan & Prinsip Privasi

Karena **ShawtLive** berjalan tanpa akun/login server dan menyimpan seluruh konfigurasi serta rekaman secara lokal di perangkat (Dexie.js / IndexedDB), sistem ini menyediakan 3 informasi dasar secara minimal:

1. **Mengukur Pemakaian Aktif (`active_days` & `total_pings`)**
   Mengirim **1× ping setiap kali sesi aplikasi dibuka** (`action: "ping"`). Di Google Sheets, setiap pembukaan menambah `total_pings` (`+1`), sedangkan `active_days` hanya bertambah (`+1`) saat tanggal lokal berbeda—tanpa melacak klik, judul lagu, atau aktivitas siaran di dalam sesi.
2. **Mengetahui Ragam Perangkat, Runtime & Nama Profil Radio (`device_type` & `radio_name`)**
   - `device_type` dideteksi otomatis di `src/utils/telemetry.ts` untuk membedakan **Browser**, **PWA**, **Android App (APK)**, **iOS App**, **Desktop (Electron)**, dan **Desktop (Tauri)**.
   - `radio_name` **hanya** mengirim nama profil radio aktif yang sudah diubah pengguna (diambil dari nama *Info Stream* aktif jika bukan default `Radio ShawtLive`, atau nama *Server* aktif jika bukan default `Server Radio`; kosong jika masih bawaan). **Tidak pernah** mengirim alamat host/IP, port, mountpoint, kata sandi, token, URL stream, deskripsi, atau kredensial apa pun.
3. **Saluran Laporan Bug & Saran Fitur Langsung di Aplikasi**
   Pengguna dapat mengirim laporan bug, saran fitur, atau pesan langsung dari **Lainnya → Tentang → Kirim Pesan** (`src/components/AboutTab.tsx`) dengan kategori dropdown, subjek opsional, kontak balik opsional, versi aplikasi (`APP_VERSION`, mis. `1.0.0`), tipe perangkat, dan nama profil radio aktif (jika diisi).

### Prinsip Privasi (*Privacy-by-Design*)
- **Tanpa Kredensial, Lokasi, atau Konten Audio:** Telemetri **tidak** mengumpulkan alamat server, kata sandi, token Worker/WHIP, sertifikat CA, judul lagu, audio/rekaman, atau lokasi GPS.
- **ID Perangkat Acak:** Identitas perangkat berupa UUID acak (`device_id` via `crypto.randomUUID()`) yang disimpan lokal di Dexie.js (dengan cadangan `localStorage` key `shawtlive_device_id` bila IndexedDB dibatasi), bukan IMEI atau akun pengguna.
- **100% Opsional & Tidak Mengganggu Siaran:** Jika perangkat offline, diblokir ekstensi, atau endpoint belum diatur, seluruh fitur siaran, DSP, dan perekaman ShawtLive tetap berjalan normal.

---

## 2. Alur Kerja Telemetri & Feedback

### A. Kapan Aplikasi Mengirim Data?
1. **Ping Aktif (`action: "ping"`):**
   Dikelola di `src/App.tsx` memakai `sendAppOpenPing()` setelah konfigurasi lokal selesai dimuat dari Dexie.js (agar `radio_name` terbaca akurat), dipicu pada 4 momen:
   1. Saat aplikasi pertama dibuka (jeda **2,5 detik** agar tidak membebani render awal).
   2. Saat koneksi internet kembali aktif (`online`) bila ping sesi ini belum berhasil terkirim.
   3. Saat pengguna kembali ke tab browser/PWA (`visibilitychange`) bila ping sesi ini belum terkirim atau sudah melewati pergantian hari lokal.
   4. Saat aplikasi native (bila dibungkus Capacitor) kembali aktif dari latar belakang (`appStateChange`), serta otomatis setelah pengguna berhasil mengirim feedback.

   Status pengiriman disimpan di memori sesi (`hasPingedThisSession`), sehingga berpindah tab cepat di hari yang sama tidak mengirim ping ganda, dan hanya ditandai berhasil bila server membalas JSON valid `{ "status": "success" }`.

2. **Laporan Bug / Saran Fitur / Pesan (`action: "feedback"`):**
   Dikirim lewat `submitFeedback()` saat pengguna menekan **Kirim Saran & Laporan Bug** di halaman **Tentang**.
   - **Berhasil:** Menampilkan notifikasi sukses dan mengosongkan form.
   - **Gagal:** Menampilkan kotak error berisi alasan & kode error (`offline`, `telemetry_endpoint_not_configured`, `http_403`, dll.). Jika Anda mengisi `APP_LINKS.developer.supportEmail` di `src/data/appInfo.ts`, tombol alternatif **Buka Aplikasi Email** (`mailto:`) otomatis ikut muncul.

### B. Penentuan Endpoint
`getTelemetryEndpoint()` di `src/utils/telemetry.ts` memilih endpoint secara berurutan:
1. `localStorage.getItem('shawtlive_cf_endpoint')` *(override sementara untuk debugging; hanya menerima jalur `/...`, `https://`, atau `http://localhost` / `http://127.0.0.1`)*.
2. `VITE_TELEMETRY_ENDPOINT` atau `VITE_TELEMETRY_WORKER_URL` *(disuntikkan saat `npm run build`)*.
3. Fallback otomatis: `'/api/register'` untuk Web/PWA, atau `null` pada runtime native (Capacitor/Electron/Tauri) bila env build kosong.

> **Catatan PWA:** `vite.config.ts` sudah menyertakan `navigateFallbackDenylist: [/^\/api\//, /^\/ws\//]`, sehingga Service Worker offline tidak akan mencegat `/api/register` menjadi `index.html`.

### C. Arsitektur Keamanan Berlapis

#### Mode A — Arsitektur 2 Lapis *(Disarankan)*
```text
[Web / PWA] ── POST /api/register ─────────────────────────┐
                                                           ▼
[Native APK / Desktop] ── POST https://domain-anda.com/api/register
                               │
                               ▼
[Layer 1: server.ts (Node/Express) ATAU functions/api/register.js (CF Pages)]
       │  - Validasi Origin (same-origin, origin native, atau TELEMETRY_ALLOWED_ORIGIN)
       │  - Rate limit per IP (pada server.ts: 20 ping/mnt, 5 feedback/mnt, 15 deep-check/mnt)
       │  - Validasi JSON, action ('ping' | 'feedback'), & batas payload (maks. 16 KB)
       │  - Membaca TELEMETRY_WORKER_URL (wajib https://) & menyisipkan header X-Worker-Secret
       ▼
[Layer 2: cloudflare-worker/telemetry-worker.js]
       │  - Memverifikasi X-Worker-Secret dengan perbandingan constant-time (SHA-256)
       │  - Gagal tertutup (503) bila REQUIRE_WORKER_SECRET=true tetapi secret kosong
       │  - Menyembunyikan GAS_WEBHOOK_URL (wajib https://script.google.com/macros/.../exec)
       │    & menyisipkan GAS_SHARED_SECRET
       │  - Memvalidasi respons GAS berupa JSON valid (menolak halaman HTML login -> 502)
       ▼
[Google Apps Script Web App: doPost(e)]
       │  - Mencocokkan secret dengan GAS_SHARED_SECRET (Script Properties, gagal tertutup jika kosong)
       │  - LockService + sanitasi formula spreadsheet (=, +, -, @, tab, CR)
       ▼
[Google Sheets]
   ├── Tab "Users"     -> Masa aktif perangkat, total ping, & nama profil radio aktif
   └── Tab "Feedback"  -> Laporan Bug, Saran Fitur, Pesan, kontak opsional, & nama profil radio
```

#### Mode B — Direct Worker *(Opsional untuk hosting statis tanpa server/Pages Function)*
Set `REQUIRE_WORKER_SECRET = "false"` dan isi `ALLOWED_ORIGINS` pada `telemetry-worker.js`, lalu isi `VITE_TELEMETRY_WORKER_URL` saat `npm run build`. URL GAS & `GAS_SHARED_SECRET` tetap tersembunyi di Worker.

---

## 3. Peta Variabel & Pasangannya (Wajib Cocok!)

| Tempat Pengaturan | Nama Variabel | Tipe | Isi / Nilai | Pasangannya / Keterangan |
| :--- | :--- | :--- | :--- | :--- |
| **GAS** (*Script Properties*) | `GAS_SHARED_SECRET` | Text | String acak rahasia #1 *(wajib diisi)* | Harus sama persis dengan `GAS_SHARED_SECRET` di **Worker** |
| **Cloudflare Worker** | `GAS_WEBHOOK_URL` | **Secret** | URL `/exec` Web App GAS | Alamat Web App GAS Anda |
| **Cloudflare Worker** | `GAS_SHARED_SECRET` | **Secret** | String acak rahasia #1 | Sama persis dengan di **GAS** |
| **Cloudflare Worker** | `WORKER_SHARED_SECRET` | **Secret** | String acak rahasia #2 *(beda dari #1)* | Sama persis dengan `TELEMETRY_WORKER_SECRET` di **Layer 1** |
| **Cloudflare Worker** | `REQUIRE_WORKER_SECRET` | **Text** | `true` *(Mode A)* / `false` *(Mode B)* | Wajib `true` bila melewati `/api/register` |
| **Cloudflare Worker** | `ALLOWED_ORIGINS` | **Text** | Domain web, mis. `https://domain-anda.com` | Dipakai pada Mode B (jangan pakai `*`) |
| **Server / CF Pages** | `TELEMETRY_WORKER_URL` | **Secret / Encrypt** | URL Worker (`https://...workers.dev`) | Wajib `https://` |
| **Server / CF Pages** | `TELEMETRY_WORKER_SECRET` | **Secret / Encrypt** | String acak rahasia #2 | Sama persis dengan `WORKER_SHARED_SECRET` di **Worker** |
| **Server / CF Pages** *(Opsional)* | `TELEMETRY_ALLOWED_ORIGIN` | **Text** | Domain tambahan (pisahkan koma) | Origin native sudah diizinkan otomatis |
| **Build Env** *(Opsional)* | `VITE_TELEMETRY_ENDPOINT` | Env | `https://domain-anda.com/api/register` | Wajib untuk build native (APK/Desktop) pada Mode A |
| **Build Env** *(Opsional)* | `VITE_TELEMETRY_WORKER_URL` | Env | `https://...workers.dev` | Hanya untuk Mode B tanpa `/api/register` |

> **Cara membuat string acak untuk secret:**
> - Linux/macOS/Git Bash: `openssl rand -hex 24`
> - Windows PowerShell: `-join ((1..24) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })`
> - Console Browser: `Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('')`

---

## 4. Skema Kolom Google Sheets

### Tab `Users` (`action: "ping"`)
| Kolom | Header | Keterangan |
| :---: | :--- | :--- |
| **A** | `first_seen` | Timestamp ISO pertama kali perangkat tercatat |
| **B** | `last_ping` | Timestamp ISO ping terakhir |
| **C** | `last_ping_date` | Tanggal lokal terakhir (`YYYY-MM-DD`, diformat teks `@`) |
| **D** | `device_id` | UUID acak perangkat (lokal) |
| **E** | `device_type` | Model/OS & runtime (mis. `Windows · Browser`, `SM-A546E (Android 14) · PWA`) |
| **F** | `radio_name` | **Nama profil radio aktif saja** (kosong jika masih bawaan; tanpa host/sandi/token) |
| **G** | `active_days` | Jumlah hari unik aplikasi dibuka (`+1` hanya saat tanggal berbeda) |
| **H** | `total_pings` | Total pembukaan aplikasi yang terhubung internet (`+1` tiap sesi) |
| **I** | `app_version` | Versi ShawtLive format SemVer (mis. `1.0.0`) |

### Tab `Feedback` (`action: "feedback"`) — *Otomatis dibuat oleh script*
| Kolom | Header | Keterangan |
| :---: | :--- | :--- |
| **A** | `timestamp` | Timestamp ISO saat laporan dikirim |
| **B** | `device_id` | UUID acak perangkat pengirim |
| **C** | `device_type` | Model/OS & runtime perangkat pengirim |
| **D** | `radio_name` | Nama profil radio aktif pengirim *(jika ada)* |
| **E** | `kategori` | `Bug`, `Saran Fitur`, atau `Pesan` |
| **F** | `pesan` | `[Subjek] Isi pesan` (maks. 1500 karakter di UI, 2000 di server) |
| **G** | `kontak` | Kontak balik opsional (Email / WhatsApp / Telegram) |
| **H** | `app_version` | Versi ShawtLive (mis. `1.0.0`) |
| **I** | `status` | Diisi otomatis `'Baru'` |

---

## 5. Panduan Setting Langkah demi Langkah

### Tahap 1 — Siapkan Google Sheets & Google Apps Script (GAS)
1. Buka [Google Sheets](https://sheets.google.com), buat spreadsheet baru (mis. `ShawtLive Telemetry & Feedback`), lalu ubah nama tab pertama menjadi **`Users`**.
2. Klik **Extensions (Ekstensi) → Apps Script**, hapus kode bawaan, lalu tempel kode berikut:

```javascript
function ensureHeaders_(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    return;
  }
  var firstRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var hasHeader =
    String(firstRow[0]).trim() === headers[0] &&
    String(firstRow[1]).trim() === headers[1];
  if (!hasHeader) {
    sheet.insertRowBefore(1);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
}

function safeText_(val) {
  var s = String(val == null ? '' : val);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function constantTimeEquals_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  var maxLen = Math.max(sa.length, sb.length);
  var diff = sa.length ^ sb.length;
  for (var i = 0; i < maxLen; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function formatDateCell_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  return String(val || '').trim().slice(0, 10);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    var expectedSecret = String(
      PropertiesService.getScriptProperties().getProperty('GAS_SHARED_SECRET') || ''
    ).trim();
    if (!expectedSecret) {
      return jsonOut_({ status: 'error', message: 'secret_not_configured' });
    }
    if (!constantTimeEquals_(String(data.secret || '').trim(), expectedSecret)) {
      return jsonOut_({ status: 'error', message: 'unauthorized' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var nowIso = new Date().toISOString();
    var todayWib = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
    var action = String(data.action || 'ping').toLowerCase();
    var deviceId = String(data.device_id || '').trim().slice(0, 100);
    var deviceType = String(data.device_type || 'Perangkat Tidak Dikenal').trim().slice(0, 160);
    var radioName = String(data.radio_name || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 120);
    var appVersion = String(data.app_version || '').trim().slice(0, 32);

    if (action === 'feedback') {
      var fbSheet = ss.getSheetByName('Feedback') || ss.insertSheet('Feedback');
      var fbHeaders = [
        'timestamp',
        'device_id',
        'device_type',
        'radio_name',
        'kategori',
        'pesan',
        'kontak',
        'app_version',
        'status'
      ];
      ensureHeaders_(fbSheet, fbHeaders);

      var category = String(data.category || 'Pesan').trim().slice(0, 32);
      var message = String(data.message || '').trim().slice(0, 2000);
      var contact = String(data.contact || '').trim().slice(0, 160);
      if (!message) {
        return jsonOut_({ status: 'error', message: 'empty_message' });
      }

      fbSheet.appendRow([
        nowIso,
        safeText_(deviceId),
        safeText_(deviceType),
        safeText_(radioName),
        safeText_(category),
        safeText_(message),
        safeText_(contact),
        safeText_(appVersion),
        'Baru'
      ]);
      return jsonOut_({ status: 'success', action: 'feedback' });
    }

    var userSheet = ss.getSheetByName('Users') || ss.getSheetByName('users') || ss.insertSheet('Users');
    var userHeaders = [
      'first_seen',
      'last_ping',
      'last_ping_date',
      'device_id',
      'device_type',
      'radio_name',
      'active_days',
      'total_pings',
      'app_version'
    ];
    ensureHeaders_(userSheet, userHeaders);

    var pingDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data.local_date || ''))
      ? String(data.local_date)
      : todayWib;

    var values = userSheet.getDataRange().getValues();
    var rowIndex = -1;
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][3] || '').trim() === deviceId && deviceId !== '') {
        rowIndex = i + 1;
        break;
      }
    }

    if (rowIndex > 0) {
      var prevDate = formatDateCell_(values[rowIndex - 1][2]);
      var prevDays = Number(values[rowIndex - 1][6] || 0) || 0;
      var prevPings = Number(values[rowIndex - 1][7] || 0) || 0;
      var nextDays = prevDate !== pingDate ? prevDays + 1 : Math.max(1, prevDays);
      var nextPings = prevPings + 1;

      userSheet.getRange(rowIndex, 2).setValue(nowIso);
      userSheet.getRange(rowIndex, 3).setNumberFormat('@').setValue(pingDate);
      if (deviceType && deviceType !== 'Perangkat Tidak Dikenal') {
        userSheet.getRange(rowIndex, 5).setValue(safeText_(deviceType));
      }
      if (radioName) {
        userSheet.getRange(rowIndex, 6).setValue(safeText_(radioName));
      }
      userSheet.getRange(rowIndex, 7).setValue(nextDays);
      userSheet.getRange(rowIndex, 8).setValue(nextPings);
      if (appVersion) {
        userSheet.getRange(rowIndex, 9).setValue(safeText_(appVersion));
      }

      return jsonOut_({ status: 'success', action: 'ping', active_days: nextDays, total_pings: nextPings });
    }

    userSheet.appendRow([
      nowIso,
      nowIso,
      pingDate,
      safeText_(deviceId),
      safeText_(deviceType),
      safeText_(radioName),
      1,
      1,
      safeText_(appVersion)
    ]);
    userSheet.getRange(userSheet.getLastRow(), 3).setNumberFormat('@');

    return jsonOut_({ status: 'success', action: 'ping', active_days: 1, total_pings: 1 });
  } catch (err) {
    return jsonOut_({ status: 'error', message: 'internal_error' });
  } finally {
    lock.releaseLock();
  }
}
```

3. Klik **Save (Simpan)**.
4. Buka **Project Settings (ikon roda gigi) → Script Properties** → tambahkan **`GAS_SHARED_SECRET`** berisi string acak rahasia #1.
5. Klik **Deploy → New deployment** *(atau **Manage deployments → Edit → Version: New version → Deploy** saat memperbarui)*:
   - **Type:** `Web app`
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(tetap aman karena setiap request wajib mencocokkan `GAS_SHARED_SECRET`)*.
6. Salin **Web app URL** berakhiran **`/exec`** *(bukan `/dev`)*.

---

### Tahap 2 — Deploy Cloudflare Worker Proxy (`cloudflare-worker/telemetry-worker.js`)

#### Cara A: Lewat Dashboard Cloudflare *(Tanpa Terminal)*
1. Buka **Cloudflare Dashboard → Workers & Pages → Create → Start with Hello World!** (beri nama mis. `shawtlive-telemetry-proxy`) → **Deploy**.
2. Klik **Edit code**, hapus isi bawaan, lalu **salin seluruh isi `cloudflare-worker/telemetry-worker.js`** → klik **Deploy**.
3. Buka **Settings → Variables and Secrets → Add**, lalu tambahkan:
   - `GAS_WEBHOOK_URL` (**Secret**) → URL `/exec` GAS.
   - `GAS_SHARED_SECRET` (**Secret**) → String acak rahasia #1 *(sama persis dengan di GAS)*.
   - `WORKER_SHARED_SECRET` (**Secret**) → String acak rahasia #2.
   - `REQUIRE_WORKER_SECRET` (**Text**) → `true` *(Mode A)* atau `false` *(Mode B)*.
   - `ALLOWED_ORIGINS` (**Text**) → Domain web Anda, mis. `https://domain-anda.com`.
4. Klik **Deploy** dan catat URL Worker (`https://shawtlive-telemetry-proxy.<subdomain>.workers.dev`).

#### Cara B: Lewat Wrangler CLI
```bash
cd cloudflare-worker
cp telemetry-wrangler.toml.example telemetry-wrangler.toml
npx wrangler deploy --config telemetry-wrangler.toml
npx wrangler secret put GAS_WEBHOOK_URL --config telemetry-wrangler.toml
npx wrangler secret put GAS_SHARED_SECRET --config telemetry-wrangler.toml
npx wrangler secret put WORKER_SHARED_SECRET --config telemetry-wrangler.toml
```

---

### Tahap 3 — Hubungkan ke Server ShawtLive atau Cloudflare Pages (Layer 1)

- **Jika menjalankan server Express (`server.ts` — mis. Cloud Run / VPS / Node.js):**
  Tambahkan pada panel **Secrets / Environment Variables** (lihat `.env.example`):
  - `TELEMETRY_WORKER_URL` = URL Worker Anda (`https://...workers.dev`)
  - `TELEMETRY_WORKER_SECRET` = String acak rahasia #2
  - *(Opsional)* `TELEMETRY_ALLOWED_ORIGIN` = domain tambahan (pisahkan koma)
- **Jika men-deploy hasil build statis ke Cloudflare Pages:**
  File `functions/api/register.js` sudah siap dipakai. Tambahkan variabel yang sama (bertipe **Encrypt**) di **Pages → Settings → Environment variables → Production**, lalu lakukan **Retry deployment**.

---

## 6. Verifikasi & Pemecahan Masalah

### Uji Diagnostik Server (`?deep=1`)
Buka URL berikut di browser:
```text
https://domain-anda.com/api/register?deep=1
```
Respons sehat (Mode A):
```json
{
  "ok": true,
  "configured": true,
  "via": "worker",
  "hasServerWorkerSecret": true,
  "workerStatus": 200,
  "workerConfigured": true,
  "workerRequireSecret": true,
  "workerHasSecret": true,
  "workerHasGasSecret": true
}
```
*(Pada Cloudflare Pages Function, nama field boolean-nya `hasPagesWorkerSecret`.)*

### Uji Ping & Form Pesan
1. Buka ShawtLive di jendela **Incognito/Private** baru, ubah nama **Info Stream** (mis. `Radio Suara Nusantara`), lalu muat ulang halaman. Setelah ~3 detik, cek tab `Users` di Google Sheets—baris baru akan menampilkan `device_type` dan `radio_name: Radio Suara Nusantara`.
2. Buka **Lainnya → Tentang → Kirim Pesan**, pilih kategori, isi pesan, lalu kirim. Pastikan notifikasi sukses muncul dan baris baru masuk ke tab `Feedback`.
3. Untuk mengarahkan endpoint sementara saat debugging di DevTools Console (tanpa rebuild):
   ```javascript
   localStorage.setItem('shawtlive_cf_endpoint', 'https://domain-anda.com/api/register');
   ```
   *(Hapus kembali dengan `localStorage.removeItem('shawtlive_cf_endpoint')` setelah selesai.)*

### Daftar Error Umum
| Kode / Gejala | Penyebab | Solusi |
| :--- | :--- | :--- |
| `telemetry_endpoint_not_configured` | `TELEMETRY_WORKER_URL` belum diisi (atau `VITE_TELEMETRY_ENDPOINT` kosong di build native) | Isi `TELEMETRY_WORKER_URL` (`https://...`) lalu restart/redeploy server atau Pages. |
| `403 unauthorized_worker_caller` | `WORKER_SHARED_SECRET` berbeda dengan `TELEMETRY_WORKER_SECRET` | Samakan persis kedua secret tanpa spasi, lalu restart/redeploy Layer 1. |
| `503 worker_secret_not_configured` | `REQUIRE_WORKER_SECRET=true` tetapi `WORKER_SHARED_SECRET` belum dibuat di Worker | Tambahkan secret `WORKER_SHARED_SECRET` di Cloudflare Worker lalu deploy ulang. |
| `502 unauthorized` / `secret_not_configured` | `GAS_SHARED_SECRET` di Worker dan GAS tidak cocok atau belum diisi | Samakan `GAS_SHARED_SECRET` di Worker dan *Script Properties* GAS. |
| `502 gas_auth_required_or_html_response` | URL GAS masih `/dev` atau akses Web App belum *Anyone* | Gunakan URL `/exec`, set *Who has access: Anyone*, dan deploy versi baru. |
| `403 origin_not_allowed` | Origin web eksternal belum terdaftar | Tambahkan domain asal ke `TELEMETRY_ALLOWED_ORIGIN` (Layer 1) atau `ALLOWED_ORIGINS` (Worker Mode B). |
