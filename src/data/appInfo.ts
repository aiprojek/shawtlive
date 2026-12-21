export const APP_NAME = 'ShawtLive';
export const APP_TAGLINE = 'Siaran Radio Web Mobile-First';
export const APP_DESCRIPTION =
  'Siaran radio web langsung ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP dari browser atau ponsel. Lengkap dengan DSP, EQ 10 pita, rekam lokal & PWA offline.';

/**
 * Selaraskan nilai ini dengan field "version" di package.json dan README.md setiap kali merilis versi baru.
 * Mengikuti Semantic Versioning 2.0.0 (lihat bagian Standar Pemversian di README.md).
 */
export const APP_VERSION = '1.0.0';
export const APP_RELEASE_DATE = '21 Desember 2026';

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
  items: ReleaseNoteItem[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: '1.0.0',
    date: '21 Des 2026',
    title: 'Rilis Stabil Perdana ShawtLive',
    items: [
      {
        kind: 'Baru',
        text: 'Siaran radio langsung dari browser dan ponsel ke server Icecast, SHOUTcast v1/v2, Radio.co, serta WebRTC WHIP (termasuk server TURN kustom), lengkap dengan multi-profil, sambung ulang otomatis, pengiriman judul lagu real-time via soket TCP, serta pemantauan jumlah pendengar.',
      },
      {
        kind: 'Baru',
        text: 'Jalur relay ganda siap pakai: Jalur 1 utama dengan dukungan dua Worker cadangan otomatis (auto-failover), penulisan soket TCP berantrean, dan pembacaan respons kontinu, serta Jalur 2 cadangan pribadi gratis di Cloudflare lengkap dengan panduan pemasangan GUI langsung dari browser.',
      },
      {
        kind: 'Baru',
        text: 'Studio audio dan DSP real-time: input ganda dengan antrean lagu (Web Deck) dan kirim judul otomatis, Talkover/Auto-Ducking, Push-to-Talk, 6 pad soundboard, EQ 10 pita + preset kustom, High-Pass Filter 24 dB/oktaf, kompresor, limiter, Noise Gate berhisteresis 4,5 dB, serta fitur Peredam Dengung & Bising Studio (De-Hum 50/60 Hz) aktif bawaan.',
      },
      {
        kind: 'Baru',
        text: 'Perekaman lokal WAV, MP3 (Web Worker), atau WebM Opus dengan penyimpanan bertahap ke IndexedDB, pemulihan draf otomatis bila tab tertutup, pemisahan file tanpa jeda, serta pemantauan ruang penyimpanan.',
      },
      {
        kind: 'Baru',
        text: 'Dukungan penuh PWA yang bisa diinstal dan dibuka offline, tombol cek pembaruan manual dengan banner aman tanpa memutus siaran, keepalive latar belakang senyap agar siaran tetap berjalan saat diminimalkan, dukungan kontroler MIDI, pintasan keyboard, perlindungan tab ganda, serta tipografi IBM Plex Sans & Plus Jakarta Sans.',
      },
      {
        kind: 'Keamanan',
        text: 'Validasi alamat tujuan dan token relay, pembatasan percobaan kredensial metadata SHOUTcast agar tidak memicu blokir IP DNAS, serta ekspor/impor konfigurasi lengkap (JSON & .buttrc) dengan opsi enkripsi AES-256-GCM.',
      },
    ],
  },
];
