export const APP_NAME = 'ShawtLive';
export const APP_TAGLINE = 'Siaran Radio Web Mobile-First';
export const APP_DESCRIPTION =
  'Aplikasi broadcast radio berbasis web mobile-first dengan pengolahan DSP, perekaman lokal, Web Audio API, WebRTC WHIP, dan jalur ganda Cloudflare Worker.';

/**
 * Selaraskan nilai ini dengan field "version" di package.json dan README.md setiap kali merilis versi baru.
 * Mengikuti Semantic Versioning 2.0.0 (lihat bagian Standar Pemversian di README.md).
 */
export const APP_VERSION = '1.0.6';
export const APP_RELEASE_DATE = '21 Desember 2026';
export const WORKER_COMPAT_VERSION = '1.5';

export interface ProjectLink {
  label: string;
  handle: string;
  url: string;
  description: string;
  draft: boolean;
}

export const APP_LINKS = {
  developer: {
    name: 'AI Projek',
    url: 'https://aiprojek01.my.id',
    // Opsional: isi email dukungan agar tombol "Buka Aplikasi Email" muncul bila pengiriman masukan gagal.
    supportEmail: '',
  },
  license: {
    name: 'GNU GPLv3',
    fullName: 'GNU General Public License v3.0',
    summary:
      'Perangkat lunak bebas dan sumber terbuka. Anda bebas menggunakan, mempelajari, memodifikasi, dan membagikan kembali di bawah ketentuan lisensi yang sama.',
    url: 'https://www.gnu.org/licenses/gpl-3.0.html',
  },
  donation: {
    label: 'Dukung Pengembangan',
    platform: 'Lynk.id',
    description: 'Bantu menjaga pengembangan dan biaya operasional jalur gratis ShawtLive.',
    url: 'https://lynk.id/aiprojek/s/bvBJvdA',
  },
  // Ubah `url`, `handle`, dan set `draft: false` setelah repositori GitHub / Telegram resmi aktif.
  github: {
    label: 'Repositori GitHub',
    handle: 'github.com/aiprojek/shawtlive',
    url: 'https://github.com/aiprojek/shawtlive',
    description: 'Kode sumber, pelacakan isu, dan kontribusi komunitas.',
    draft: false,
  } satisfies ProjectLink,
  telegram: {
    label: 'Telegram',
    handle: 't.me/aiprojek_community/32',
    url: 'https://t.me/aiprojek_community/32',
    description: 'Info pembaruan, diskusi pengguna, dan dukungan komunitas.',
    draft: false,
  } satisfies ProjectLink,
} as const;

export interface ReleaseNoteItem {
  kind: 'Baru' | 'Perbaikan' | 'Keamanan' | 'Panduan';
  text: string;
}

export interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  workerUpdated?: boolean;
  items: ReleaseNoteItem[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: '1.0.6',
    date: '21 Des 2026',
    title: 'Peredam Dengung 50/60 Hz & Penyempurnaan Noise Gate Studio',
    items: [
      {
        kind: 'Baru',
        text: 'Menambahkan fitur Peredam Dengung & Bising Studio (De-Hum) aktif bawaan: memotong dengung listrik 50/60 Hz beserta harmoniknya (100/120 Hz), saringan sub-bass 24 dB/oktaf, pengurang desis ADC 10 kHz, serta peredam bising latar halus saat jeda bicara.',
      },
      {
        kind: 'Perbaikan',
        text: 'Memperbaiki Noise Gate AudioWorklet dengan detektor amplop, histeresis 4,5 dB, dan waktu tahan 180 ms agar tidak lagi menghasilkan suara bergetar/dengung kasar (chatter) saat memotong kebisingan.',
      },
      {
        kind: 'Perbaikan',
        text: 'Menghilangkan osilasi 20 Hz dari jalur keepalive latar belakang, mencegah konflik sample-rate paksa dengan pemrosesan suara browser (EC/NS/AGC), serta mencegah mikrofon ganda akibat pemanggilan ulang getUserMedia yang bertumpuk.',
      },
    ],
  },
  {
    version: '1.0.5',
    date: '21 Des 2026',
    title: 'Perbaikan Penerimaan Frame Audio WebSocket (Blob & ArrayBuffer) di Cloudflare Worker',
    workerUpdated: true,
    items: [
      {
        kind: 'Perbaikan',
        text: 'Mengatur server.binaryType = "arraybuffer" sebelum accept() sekaligus mendukung penerimaan frame biner berbentuk Blob di Cloudflare Worker (v1.5) agar paket audio dari browser tidak diabaikan pada runtime Cloudflare terbaru (compatibility_date Maret 2026 ke atas).',
      },
      {
        kind: 'Perbaikan',
        text: 'Aplikasi kini otomatis memperingatkan saat Worker terhubung masih berada di bawah v1.5 agar pengguna langsung memperbarui skrip Worker di Cloudflare.',
      },
    ],
  },
  {
    version: '1.0.4',
    date: '21 Des 2026',
    title: 'Perbaikan Aliran Audio Cloudflare Worker & Deteksi Versi Worker',
    workerUpdated: true,
    items: [
      {
        kind: 'Perbaikan',
        text: 'Memperbaiki antrean penulisan soket TCP di Cloudflare Worker (writeChain + ctx.waitUntil), pembacaan kontinu socket.readable, serta mencegah jeda 10 detik saat handshake SHOUTcast pasca-OK2.',
      },
      {
        kind: 'Baru',
        text: 'Worker kini melaporkan versi aktif (v1.4) di /health, sesi siaran, dan tombol Uji jalur sehingga langsung terlihat apakah Worker yang dipakai sudah terbaru atau masih versi lama.',
      },
      {
        kind: 'Perbaikan',
        text: 'Log siaran dan peringatan antarmuka kini menampilkan alamat host Worker aktif, versi Worker, serta rincian hambatan TCP bila data audio tertahan.',
      },
    ],
  },
  {
    version: '1.0.3',
    date: '20 Des 2026',
    title: 'Perbaikan Diagnostik Aliran Audio Relay & Handshake SHOUTcast',
    workerUpdated: true,
    items: [
      {
        kind: 'Perbaikan',
        text: 'Memperbaiki bug yang membuat peringatan gangguan penerusan relay atau antrean penuh terhapus otomatis oleh pembacaan VU meter mikrofon.',
      },
      {
        kind: 'Perbaikan',
        text: 'Menambahkan verifikasi penerusan audio Worker ke server radio setelah 4 detik mengudara beserta pelaporan jumlah paket yang diteruskan maupun yang terbuang di Log.',
      },
      {
        kind: 'Perbaikan',
        text: 'Menyempurnakan pembacaan penuh respons OK2/icy-caps pada jabat tangan SHOUTcast di Cloudflare Worker serta mendukung penerimaan buffer biner TypedArray.',
      },
    ],
  },
  {
    version: '1.0.2',
    date: '20 Des 2026',
    title: 'Penyempurnaan Respons Metadata SHOUTcast & Pencocokan ID',
    workerUpdated: true,
    items: [
      {
        kind: 'Perbaikan',
        text: 'Worker kini menerima baris status "ICY 200 OK" dari server SHOUTcast DNAS v1 saat pembaruan judul lagu melalui soket TCP.',
      },
      {
        kind: 'Perbaikan',
        text: 'Loop percobaan kredensial metadata SHOUTcast di Worker dibatasi maksimal 3 kandidat dan langsung berhenti saat password/login ditolak (401/403) atau SID tidak ditemukan agar IP Worker tidak diblokir DNAS.',
      },
      {
        kind: 'Perbaikan',
        text: 'Endpoint fallback /metadata di Worker langsung memakai soket TCP agar port kustom SHOUTcast/Icecast tidak terabaikan di Cloudflare, serta pencocokan balasan metadata_result di klien kini ketat berdasar ID permintaan.',
      },
    ],
  },
  {
    version: '1.0.1',
    date: '20 Des 2026',
    title: 'Perbaikan Metadata Worker, Diagnostik Audio, & Keamanan SHOUTcast',
    workerUpdated: true,
    items: [
      {
        kind: 'Perbaikan',
        text: 'Pengiriman judul lagu (metadata) saat siaran melalui Cloudflare Worker Jalur 1 & Jalur 2 kini dikirim langsung lewat sesi WebSocket menggunakan soket TCP ke server Icecast, SHOUTcast v1/v2, dan Radio.co, lengkap dengan verifikasi respons dan coba ulang otomatis setelah terhubung.',
      },
      {
        kind: 'Perbaikan',
        text: 'Handshake SHOUTcast v2 otomatis mengabaikan username default "source" pada baris password serta menyempurnakan pembacaan respons OK2/icy-caps tanpa memutus kompatibilitas SHOUTcast v1.',
      },
      {
        kind: 'Perbaikan',
        text: 'Menambahkan diagnostik audio yang lebih cepat saat 0 B terkirim, deteksi keheningan mikrofon, serta peringatan antrean paket penuh (flushBatch drop).',
      },
      {
        kind: 'Keamanan',
        text: 'Endpoint /health Worker dan uji jalur di aplikasi kini menampilkan pengingat bila RELAY_TOKEN belum dipasang, serta menyelaraskan batas waktu idle WebSocket Worker menjadi 15 detik sesuai panduan.',
      },
    ],
  },
  {
    version: '1.0.0',
    date: '17 Des 2026',
    title: 'Rilis Perdana ShawtLive',
    items: [
      {
        kind: 'Baru',
        text: 'Siaran radio langsung dari browser dan ponsel ke server Icecast, SHOUTcast v1/v2, Radio.co, serta WebRTC WHIP (termasuk server TURN opsional), lengkap dengan multi-profil, sambung ulang otomatis, pembaruan judul lagu, dan info pendengar.',
      },
      {
        kind: 'Baru',
        text: 'Jalur relay ganda siap pakai: Jalur 1 utama dengan dukungan hingga dua Worker bawaan berpindah otomatis (atau relay bawaan server), serta Jalur 2 cadangan pribadi gratis di Cloudflare lengkap dengan panduan pembuatan langsung dari browser.',
      },
      {
        kind: 'Baru',
        text: 'Studio audio dan pengolahan DSP: input ganda dengan pemutar antrean lagu (Web Deck) dan kirim judul otomatis, Talkover/Auto-Ducking, Push-to-Talk, 6 pad soundboard, EQ 10 pita dengan preset kustom, noise gate, high-pass, kompresor, dan limiter.',
      },
      {
        kind: 'Baru',
        text: 'Rekaman lokal format WAV, MP3, atau WebM Opus dengan simpan bertahap dan pemulihan draf otomatis bila tab tertutup, pemisahan file tanpa jeda, serta penyimpanan lokal berkapasitas besar lengkap dengan indikator ruang.',
      },
      {
        kind: 'Baru',
        text: 'Dukungan penuh PWA yang bisa diinstal dan dibuka saat offline, pembaruan aman tanpa memutus siaran, perlindungan sesi (peringatan sebelum menutup tab dan deteksi tab ganda), dukungan kontroler MIDI, pintasan keyboard, serta halaman Tentang.',
      },
      {
        kind: 'Keamanan',
        text: 'Validasi alamat tujuan dan pembatasan koneksi otomatis pada jalur relay, serta ekspor/impor konfigurasi lengkap (JSON & .buttrc) dengan opsi menyembunyikan atau mengenkripsi kata sandi dan token.',
      },
    ],
  },
];
