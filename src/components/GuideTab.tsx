import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  HelpCircle,
  Keyboard,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { SectionHeading } from './ui/Controls';

export type GuideNavigateTarget = {
  tab: 'connections' | 'audio' | 'dsp' | 'record' | 'more';
  sub?: string;
};

interface SetupStep {
  step: number;
  title: string;
  location: string;
  summary: string;
  details: string[];
  target?: GuideNavigateTarget;
  targetLabel?: string;
}

interface FeatureGuideItem {
  id: string;
  title: string;
  badge?: string;
  summary: string;
  points: string[];
  target?: GuideNavigateTarget;
  targetLabel?: string;
}

interface FaqItem {
  question: string;
  answer: string;
}

const SETUP_STEPS: readonly SetupStep[] = [
  {
    step: 1,
    title: 'Tambah Server Siaran',
    location: 'Koneksi → Server',
    summary: 'Masukkan detail server tujuan sebelum pertama kali mengudara.',
    details: [
      'Pilih protokol server: Icecast, SHOUTcast v1, SHOUTcast v2, Radio.co, atau WebRTC WHIP.',
      'Isi alamat host, port, kata sandi, serta mountpoint (Icecast) atau Stream ID / SID (SHOUTcast v2). Untuk WebRTC WHIP, masukkan URL endpoint WHIP dan Bearer token / server TURN bila diperlukan.',
      'Tekan tombol Uji Koneksi untuk memastikan server aktif dan kredensial benar sebelum menyimpan profil.',
    ],
    target: { tab: 'connections', sub: 'servers' },
    targetLabel: 'Buka Server',
  },
  {
    step: 2,
    title: 'Pilih Jalur Siaran (Relay)',
    location: 'Koneksi → Jalur Worker',
    summary: 'Tentukan jalur penghubung dari browser ke server radio Anda.',
    details: [
      'Jalur 1 (Utama): langsung siap pakai tanpa konfigurasi tambahan. Saat mode terkunci aktif, kualitas disetel ke MP3 Mono 44.1 kHz (32–64 kbps) agar stabil dipakai bersama.',
      'Jalur 2 (Cadangan Pribadi Gratis): buat Cloudflare Worker milik sendiri langsung lewat Dashboard GUI mengikuti panduan di dalam tab Jalur Worker jika butuh audio stereo hingga 320 kbps atau Jalur 1 sedang penuh.',
      'Catatan: protokol WebRTC WHIP terhubung langsung dari browser ke server tanpa melewati relay Worker.',
    ],
    target: { tab: 'connections', sub: 'relay' },
    targetLabel: 'Buka Jalur Worker',
  },
  {
    step: 3,
    title: 'Atur Input Audio & Encoder',
    location: 'Audio',
    summary: 'Pilih mikrofon atau soundcard, audio pendukung, dan kualitas siaran.',
    details: [
      'Pilih sumber pada Perangkat Input Utama (mikrofon internal, headset, atau audio interface USB), lalu izinkan akses mikrofon di browser.',
      'Aktifkan Input Audio Sekunder bila ingin memutar file audio/playlist lokal lewat Web Deck sekaligus berbicara.',
      'Sesuaikan format dan bitrate di bagian Encoder Siaran (pada Jalur 1 terkunci, pilihan mengikuti batas aman MP3 Mono).',
    ],
    target: { tab: 'audio', sub: 'setup' },
    targetLabel: 'Buka Audio',
  },
  {
    step: 4,
    title: 'Rapikan Suara dengan DSP',
    location: 'DSP',
    summary: 'Aktifkan peredam dengung dan pengaman volume agar suara jernih.',
    details: [
      'Peredam dengung & bising studio (De-Hum 50/60 Hz) aktif bawaan untuk mengurangi dengung listrik.',
      'Atur High-Pass Filter untuk memotong suara rendah/angin, Noise Gate untuk menahan suara latar saat Anda diam, serta EQ 10 pita (bisa disimpan sebagai preset kustom).',
      'Biarkan Safety Limiter (anti clipping) aktif agar puncak suara tidak pecah di telinga pendengar.',
    ],
    target: { tab: 'dsp' },
    targetLabel: 'Buka DSP',
  },
  {
    step: 5,
    title: 'Cek Mic & Target Volume (LUFS)',
    location: 'Konsol Utama → Cek Mic & LUFS',
    summary: 'Pastikan kekuatan suara sudah ideal sebelum masuk siaran langsung.',
    details: [
      'Buka tombol Cek Mic & LUFS pada konsol utama, lalu pilih target sesuai jenis acara: Radio (-14 LUFS), Podcast (-16 LUFS), atau Santai (-18 LUFS).',
      'Pastikan tombol Bisu (Mute) tidak aktif, tekan Mulai Cek Mic 5 Detik, lalu bicara dengan volume normal.',
      'Bila hasil terlalu pelan atau terlalu keras, gunakan tombol penyesuaian Gain satu ketukan yang disarankan.',
    ],
  },
  {
    step: 6,
    title: 'Atur Info, Timer & Mulai Siaran',
    location: 'Konsol Utama',
    summary: 'Siarkan acara Anda dan pantau kualitas serta riwayat sesinya.',
    details: [
      'Opsional: isi metadata stasiun di Koneksi → Info Stream, judul siaran di Koneksi → Judul & Stream, atau jadwalkan berhenti/mulai otomatis lewat tombol Timer & Jadwal.',
      'Ketuk Mulai Siaran dan pantau VU Meter, durasi, status jaringan, dan jumlah pendengar. Anda juga bisa menekan Rekam secara bersamaan.',
      'Setelah selesai, ketuk Hentikan Siaran. Seluruh sesi siaran tersimpan otomatis di Lainnya → Riwayat dan bisa diekspor ke CSV atau TXT.',
    ],
  },
];

const FEATURE_GUIDES: readonly FeatureGuideItem[] = [
  {
    id: 'console',
    title: 'Konsol Utama (On Air)',
    summary: 'Pusat kontrol siaran, rekaman, meteran level, dan alat bantu cepat.',
    points: [
      'Tombol utama Mulai Siaran / Hentikan Siaran (saat menghubungkan atau sambung ulang akan berubah menjadi Menghubungkan / Batalkan).',
      'Tombol Rekam untuk menyimpan arsip lokal selama maupun di luar siaran; saat merekam muncul tombol Pisah dan Stop Rekam.',
      'VU Meter stereo menampilkan level audio real-time beserta garis Peak Hold (bisa diatur di Lainnya → Umum).',
      'Layar LCD menampilkan durasi siaran, durasi rekaman (REC), sisa hitung mundur Timer secara bersamaan, status jaringan (Wi-Fi/Seluler/Offline), dan jumlah pendengar.',
      'Tersedia akses cepat Cek Mic & LUFS, Timer & Jadwal, tombol Talkover, tombol tahan Push-to-Talk (jika diaktifkan), serta bilah mini Soundboard.',
    ],
  },
  {
    id: 'servers',
    title: 'Koneksi — Server & Info Stream',
    summary: 'Kelola banyak profil server dan informasi stasiun radio.',
    points: [
      'Mendukung Icecast, SHOUTcast v1, SHOUTcast v2, Radio.co, dan WebRTC WHIP dalam banyak profil yang mudah diganti.',
      'Setiap profil dapat menyimpan host, port, mountpoint/SID, kata sandi, serta konfigurasi header/TURN kustom khusus WHIP.',
      'Tab Info Stream menyimpan profil nama radio, genre, deskripsi, dan URL stasiun yang dikirim saat siaran dimulai.',
    ],
    target: { tab: 'connections', sub: 'servers' },
    targetLabel: 'Buka Server',
  },
  {
    id: 'relay',
    title: 'Koneksi — Jalur Worker (Relay Ganda)',
    summary: 'Jembatan WebSocket ke TCP agar browser bisa siaran ke Icecast/SHOUTcast.',
    points: [
      'Jalur 1 (Utama): langsung dipakai tanpa setup pribadi dengan dukungan cadangan otomatis (auto-failover) dan pengujian latensi/slot.',
      'Jalur 2 (Cadangan Pribadi Gratis): panduan langkah demi langkah memasang Cloudflare Worker pribadi lewat Dashboard Cloudflare (GUI) lengkap dengan tombol salin skrip.',
      'Tombol Uji memeriksa status koneksi terbaru secara langsung (mengabaikan cache sementara).',
      'Pindah antara Jalur 1 dan Jalur 2 otomatis dipakai pada koneksi siaran berikutnya.',
    ],
    target: { tab: 'connections', sub: 'relay' },
    targetLabel: 'Buka Jalur Worker',
  },
  {
    id: 'song',
    title: 'Koneksi — Judul & Stream (Metadata)',
    summary: 'Perbarui judul siaran dan pantau jumlah pendengar secara otomatis.',
    points: [
      'Kirim judul siaran secara manual, terjadwal berkala, otomatis dari antrean putar Web Deck, atau dari URL eksternal.',
      'Mendukung prefiks/sufiks otomatis serta daftar riwayat judul siaran yang pernah dikirim.',
      'Pengiriman metadata memakai jalur soket langsung dan otomatis beralih ke jalur cadangan HTTP/Worker bila soket terkendala (selain kesalahan sandi).',
      'Otomasi statistik mengambil jumlah pendengar secara berkala dari server atau URL statistik kustom.',
    ],
    target: { tab: 'connections', sub: 'song' },
    targetLabel: 'Buka Judul & Stream',
  },
  {
    id: 'audio',
    title: 'Audio, Web Deck, Talkover, PTT & Soundboard',
    summary: 'Atur perangkat input, audio pengiring, efek jingle, dan kualitas encoding.',
    points: [
      'Input Utama & Input Sekunder: gabungkan suara mikrofon dengan audio latar dari perangkat kedua atau Web Deck lokal.',
      'Antrean Putar (Web Deck): muat banyak file audio sekaligus, atur urutan, putar berurutan, ulangi antrean, dan kirim judul otomatis saat audio berganti.',
      'Talkover / Auto-Ducking: meredam audio latar & soundboard secara halus ketika penyiar berbicara.',
      'Push-to-Talk (PTT): aktifkan agar mikrofon hanya terbuka saat tombol PTT di konsol atau tombol Spasi ditahan.',
      'Soundboard: 6 pad audio lokal (jingle/efek) dengan ubah nama pad dan pengatur volume master; otomatis muncul sebagai bilah mini di konsol bila minimal 1 pad berisi audio.',
      'Encoder Siaran & Ambang Deteksi Sinyal/Hening: atur format, bitrate, sample rate, kanal mono/stereo, serta otomasi deteksi hening.',
    ],
    target: { tab: 'audio', sub: 'setup' },
    targetLabel: 'Buka Audio',
  },
  {
    id: 'record',
    title: 'Perekaman Lokal & Pemulihan Draf',
    summary: 'Simpan siaran langsung ke perangkat bahkan saat sedang offline.',
    points: [
      'Mendukung format WAV, MP3 (diproses lewat Web Worker agar antarmuka tetap ringan), dan WebM Opus.',
      'Fitur Pisah file memungkinkan Anda membagi rekaman menjadi beberapa berkas tanpa jeda.',
      'Potongan rekaman disimpan bertahap ke IndexedDB sehingga dapat dipulihkan jika tab tertutup mendadak.',
      'Tersedia pengubah nama file, indikator ruang penyimpanan, tombol proteksi hapus otomatis browser, dan tombol Hapus semua dengan konfirmasi.',
    ],
    target: { tab: 'record' },
    targetLabel: 'Buka Rekaman',
  },
  {
    id: 'dsp',
    title: 'DSP (Pengolahan Audio Real-Time)',
    summary: 'Membentuk karakter suara siaran profesional langsung di browser.',
    points: [
      'Rute DSP & Gain: kendalikan gain siaran utama dan aktifkan pemrosesan DSP sesuai kebutuhan.',
      'EQ 10 Pita: atur keseimbangan frekuensi rendah hingga tinggi, lengkap dengan simpan & hapus preset kustom.',
      'De-Hum 50/60 Hz: peredam dengung listrik & bising studio bawaan.',
      'High-Pass Filter (24 dB/oktaf): memotong gemuruh frekuensi sangat rendah.',
      'Noise Gate: menahan suara latar saat penyiar tidak berbicara agar jeda terdengar bersih.',
      'Kompresor & Safety Limiter: meratakan dinamika suara dan mencegah distorsi/clipping.',
    ],
    target: { tab: 'dsp' },
    targetLabel: 'Buka DSP',
  },
  {
    id: 'mic-check',
    title: 'Cek Mic & Target Volume (LUFS)',
    badge: 'Baru v1.1',
    summary: 'Uji loudness suara selama 5 detik sebelum siaran dimulai.',
    points: [
      'Menampilkan perkiraan LUFS secara real-time beserta rentang target yang dipilih: Radio (-14), Podcast (-16), atau Santai (-18).',
      'Saat uji 5 detik berjalan, sampel audio yang sedang bisu (Mute) otomatis diabaikan dan diberi catatan peringatan bila terdeteksi.',
      'Di akhir pengujian, aplikasi memberi saran penyesuaian Gain (dB) yang bisa langsung diterapkan dengan satu ketukan.',
      'Pengukuran otomatis dijeda saat tab browser tidak aktif agar hemat baterai ponsel.',
    ],
  },
  {
    id: 'timer',
    title: 'Auto-Timer & Jadwal Mulai Otomatis',
    badge: 'Baru v1.1',
    summary: 'Kendalikan durasi dan waktu mulai siaran secara otomatis.',
    points: [
      'Auto-Stop Hitung Mundur: pilih preset 15, 30, 45, 60, 90, 120 menit atau angka kustom. Peringatan muncul 1 menit sebelum siaran berhenti otomatis.',
      'Jadwal Mulai Otomatis: atur jam mulai (HH:MM). Saat waktunya tiba, aplikasi otomatis memulai siaran (selama server aktif sudah dipilih dan status siaran tidak sedang aktif).',
      'Sisa waktu hitung mundur tampil di tombol Timer & Jadwal sekaligus pada layar LCD konsol utama.',
    ],
  },
  {
    id: 'network',
    title: 'Deteksi Perpindahan Jaringan Otomatis',
    badge: 'Baru v1.1',
    summary: 'Menangani pergantian Wi-Fi ↔ Seluler dan kondisi offline dengan lebih cepat.',
    points: [
      'Mendeteksi perubahan status online/offline dan jenis koneksi (jika didukung browser) lalu menampilkannya pada konsol.',
      'Saat perangkat berpindah antara Wi-Fi dan data seluler, aplikasi langsung menguji ulang jalur relay tanpa menunggu cache lama.',
      'Ketika siaran terputus akibat jaringan dan koneksi kembali online, aplikasi mempercepat proses sambung ulang otomatis.',
    ],
  },
  {
    id: 'history',
    title: 'Riwayat Log Siaran & Ekspor CSV/TXT',
    badge: 'Baru v1.1',
    summary: 'Arsip otomatis seluruh sesi siaran tersimpan lokal di perangkat.',
    points: [
      'Mencatat waktu mulai/selesai, nama server, jalur yang dipakai, durasi total, jumlah data terkirim, serta alasan berhenti (manual atau jaringan).',
      'Total durasi dan data tetap terakumulasi akurat walaupun sempat terjadi putus dan sambung ulang di tengah siaran.',
      'Ekspor seluruh riwayat ke format CSV (UTF-8 aman untuk spreadsheet) atau ringkasan TXT yang mudah dibaca.',
    ],
    target: { tab: 'more', sub: 'history' },
    targetLabel: 'Buka Riwayat',
  },
  {
    id: 'more-tools',
    title: 'Lainnya — Umum, MIDI, TLS, Log & Tentang',
    summary: 'Pengaturan tampilan, cadangan terenkripsi, perangkat keras, dan pembaruan.',
    points: [
      'Umum: atur skala layar, gaya VU Meter (LED Segmen / Gradien Halus), Peak Hold, jaga layar tetap menyala (Wake Lock), konfirmasi sebelum berhenti, serta panel instalasi/cek pembaruan PWA.',
      'Cadangan & Konfigurasi: ekspor/impor JSON maupun .buttrc (kompatibel BUTT). Kata sandi disembunyikan secara bawaan, dan bila disertakan dapat dikunci dengan enkripsi AES-256-GCM (.shawtlive.enc).',
      'MIDI: hubungkan kontroler MIDI USB (Chrome, Edge, atau Opera di desktop/Android) menggunakan tombol Learn untuk fader CC dan tombol NOTE_ON, termasuk mode Toggle/Tahan pada mute.',
      'TLS: opsi abaikan error sertifikat self-signed dan unggah CA kustom (.pem) khusus Relay Bawaan server Node.js (tidak berlaku untuk jalur Cloudflare).',
      'Log: catatan aktivitas sesi saat ini (tanpa menyimpan kata sandi), lengkap dengan tombol salin, unduh .txt, dan bersihkan.',
      'Tentang: versi aplikasi, tombol Cek Pembaruan, daftar Catatan Rilis, formulir Kirim Pesan dengan kontrol privasi nama profil radio, lisensi GNU GPLv3, dan tautan komunitas.',
    ],
    target: { tab: 'more', sub: 'misc' },
    targetLabel: 'Buka Umum',
  },
];

const SHORTCUTS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: 'Alt + Shift + B', action: 'Mulai / Hentikan Siaran' },
  { keys: 'Alt + Shift + R', action: 'Mulai / Hentikan Rekam' },
  { keys: 'Alt + Shift + M', action: 'Bisu / Aktifkan Siaran' },
  { keys: 'Tahan Spasi', action: 'Push-to-Talk (saat fitur PTT aktif)' },
];

const FAQS: readonly FaqItem[] = [
  {
    question: 'Mikrofon terdeteksi tetapi suara tidak masuk ke VU Meter',
    answer:
      'Pastikan izin mikrofon sudah diberikan di browser, tombol Bisu (Mute) tidak aktif, dan perangkat yang dipilih pada Audio → Perangkat Input Utama benar. Bila memakai Push-to-Talk, tahan tombol PTT atau Spasi saat berbicara.',
  },
  {
    question: 'Gagal terhubung ke server SHOUTcast atau Icecast',
    answer:
      'Periksa kembali alamat host, port, kata sandi, serta mountpoint (Icecast) atau SID (SHOUTcast v2). Coba tekan tombol Uji di Koneksi → Jalur Worker; bila Jalur 1 penuh atau lambat, beralihlah ke Jalur 2 (Cadangan Pribadi).',
  },
  {
    question: 'Judul siaran tidak ikut berubah di server radio',
    answer:
      'Pastikan opsi pembaruan judul siaran di Koneksi → Judul & Stream sudah benar. Untuk SHOUTcast v2, gunakan kata sandi admin/source yang sesuai dan pastikan tidak salah berulang kali agar IP tidak diblokir sementara oleh server.',
  },
  {
    question: 'Mengapa tombol Kontroler MIDI tidak bisa dipakai?',
    answer:
      'Fitur Web MIDI API saat ini hanya tersedia di browser berbasis Chromium (Chrome, Edge, atau Opera) pada desktop dan Android. Browser iOS/Safari atau Firefox belum mendukungnya.',
  },
  {
    question: 'Apakah aman memperbarui aplikasi saat sedang siaran?',
    answer:
      'Aman. ShawtLive tidak memuat ulang halaman secara otomatis saat siaran atau rekaman sedang aktif. Tombol Perbarui Sekarang baru dapat dipakai setelah sesi selesai, lalu setelah selesai update aplikasi langsung kembali ke halaman utama dan menampilkan catatan rilis terbaru.',
  },
  {
    question: 'Bisakah ShawtLive dipakai saat tidak ada internet?',
    answer:
      'Bisa untuk membuka aplikasi, mengatur profil, mencoba efek DSP, dan merekam audio lokal (setelah cache offline PWA aktif). Untuk mengudara langsung ke server radio tetap diperlukan koneksi internet.',
  },
];

export function GuideTab({
  onNavigate,
}: {
  onNavigate?: (tab: GuideNavigateTarget['tab'], sub?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [openFeatureId, setOpenFeatureId] = useState<string | null>('console');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredSteps = useMemo(() => {
    if (!normalizedQuery) return SETUP_STEPS;
    return SETUP_STEPS.filter(
      (s) =>
        s.title.toLowerCase().includes(normalizedQuery) ||
        s.location.toLowerCase().includes(normalizedQuery) ||
        s.summary.toLowerCase().includes(normalizedQuery) ||
        s.details.some((d) => d.toLowerCase().includes(normalizedQuery)),
    );
  }, [normalizedQuery]);

  const filteredFeatures = useMemo(() => {
    if (!normalizedQuery) return FEATURE_GUIDES;
    return FEATURE_GUIDES.filter(
      (f) =>
        f.title.toLowerCase().includes(normalizedQuery) ||
        f.summary.toLowerCase().includes(normalizedQuery) ||
        f.points.some((p) => p.toLowerCase().includes(normalizedQuery)),
    );
  }, [normalizedQuery]);

  const filteredFaqs = useMemo(() => {
    if (!normalizedQuery) return FAQS;
    return FAQS.filter(
      (item) =>
        item.question.toLowerCase().includes(normalizedQuery) ||
        item.answer.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery]);

  const hasResults =
    filteredSteps.length > 0 || filteredFeatures.length > 0 || filteredFaqs.length > 0;

  const jumpTo = (sectionId: string) => {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-6">
      {/* Header & Pencarian */}
      <div className="space-y-3.5">
        <SectionHeading
          title="Panduan Penggunaan"
          description="Alur persiapan langkah demi langkah dari tambah server hingga mengudara, beserta penjelasan fungsi setiap fitur di ShawtLive."
        />

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6F7682]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari langkah atau fitur (mis. LUFS, Worker, MIDI, Rekam)..."
            aria-label="Cari di panduan penggunaan"
            className="w-full min-h-[44px] rounded-xl bg-[#1A1D22] border border-white/[0.09] pl-10 pr-10 text-base sm:text-sm text-[#F3F4F6] placeholder:text-[#6B7280] focus:border-[#E5483F]/70 focus:outline-none focus:ring-2 focus:ring-[#E5483F]/25"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Hapus pencarian"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {!normalizedQuery && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => jumpTo('guide-setup')}
              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#16191E] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1E222A] hover:text-white transition-colors"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#E5483F]" aria-hidden="true" />
              <span className="truncate">Alur Setup</span>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('guide-features')}
              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#16191E] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1E222A] hover:text-white transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#4ADE80]" aria-hidden="true" />
              <span className="truncate">Fungsi Fitur</span>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('guide-shortcuts')}
              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#16191E] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1E222A] hover:text-white transition-colors"
            >
              <Keyboard className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" aria-hidden="true" />
              <span className="truncate">Pintasan</span>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('guide-faq')}
              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#16191E] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1E222A] hover:text-white transition-colors"
            >
              <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[#FCD34D]" aria-hidden="true" />
              <span className="truncate">Tanya Jawab</span>
            </button>
          </div>
        )}
      </div>

      {!hasResults && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#131518] px-4 py-8 text-center space-y-2">
          <p className="text-sm font-medium text-[#E5E7EB]">
            Tidak ditemukan hasil untuk “{query.trim()}”.
          </p>
          <p className="text-xs text-[#8B92A0]">
            Coba kata kunci lain seperti <span className="text-[#D1D5DB]">server</span>,{' '}
            <span className="text-[#D1D5DB]">LUFS</span>,{' '}
            <span className="text-[#D1D5DB]">timer</span>,{' '}
            <span className="text-[#D1D5DB]">rekam</span>, atau{' '}
            <span className="text-[#D1D5DB]">MIDI</span>.
          </p>
        </div>
      )}

      {/* Bagian 1: Alur Setup Step-by-Step */}
      {filteredSteps.length > 0 && (
        <section id="guide-setup" className="space-y-3 scroll-mt-4">
          <SectionHeading
            title="Alur Setup Langkah demi Langkah"
            description="Ikuti urutan 1 sampai 6 ini saat pertama kali menyiapkan siaran."
          />

          <ol className="space-y-3">
            {filteredSteps.map((item) => (
              <li
                key={item.step}
                className="rounded-2xl border border-white/[0.08] bg-[#131518] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#E5483F]/15 border border-[#E5483F]/30 font-mono-num text-xs font-bold text-[#FCA5A5]">
                      {item.step}
                    </span>
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-[#F9FAFB] leading-snug">
                        {item.title}
                      </h4>
                      <p className="mt-0.5 text-[11px] font-medium text-[#9CA3AF]">
                        Menu: <span className="text-[#D1D5DB]">{item.location}</span>
                      </p>
                    </div>
                  </div>
                  {item.target && item.targetLabel && onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate(item.target!.tab, item.target!.sub)}
                      className="hidden sm:inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-white/[0.09] bg-[#1B1F26] px-2.5 text-[11px] font-medium text-[#E5E7EB] hover:bg-[#242933] transition-colors whitespace-nowrap"
                    >
                      <span>{item.targetLabel}</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <p className="text-xs text-[#B4BAC6] leading-relaxed">{item.summary}</p>

                <ul className="space-y-1.5 pl-4 text-xs text-[#C7CCD6] leading-relaxed list-disc marker:text-[#6F7682]">
                  {item.details.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>

                {item.target && item.targetLabel && onNavigate && (
                  <div className="pt-1 sm:hidden">
                    <button
                      type="button"
                      onClick={() => onNavigate(item.target!.tab, item.target!.sub)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-[#1B1F26] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#242933] transition-colors"
                    >
                      <span>{item.targetLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Bagian 2: Penjelasan Fungsi Tiap Fitur */}
      {filteredFeatures.length > 0 && (
        <section id="guide-features" className="space-y-3 scroll-mt-4">
          <SectionHeading
            title="Penjelasan Fungsi Tiap Fitur"
            description="Ketuk salah satu modul untuk membaca rincian cara kerja dan opsinya."
          />

          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
            {filteredFeatures.map((feature) => {
              const isOpen = Boolean(normalizedQuery) || openFeatureId === feature.id;
              const panelId = `guide-feature-${feature.id}`;
              return (
                <div key={feature.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenFeatureId(openFeatureId === feature.id ? null : feature.id)}
                    className="flex w-full min-h-[54px] items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E5483F]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-[#F9FAFB]">{feature.title}</span>
                        {feature.badge && (
                          <span className="text-[11px] font-semibold text-[#4ADE80]">
                            {feature.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">
                        {feature.summary}
                      </p>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#8B92A0] transition-transform duration-150 ${
                        isOpen ? 'rotate-180 text-[#F3F4F6]' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {isOpen && (
                    <div
                      id={panelId}
                      className="border-t border-white/[0.05] bg-[#101216] px-4 py-3.5 space-y-3"
                    >
                      <ul className="space-y-2 pl-4 text-xs text-[#C7CCD6] leading-relaxed list-disc marker:text-[#6F7682]">
                        {feature.points.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                      {feature.target && feature.targetLabel && onNavigate && (
                        <div>
                          <button
                            type="button"
                            onClick={() => onNavigate(feature.target!.tab, feature.target!.sub)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#1A1D22] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#242933] transition-colors"
                          >
                            <span>{feature.targetLabel}</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Bagian 3: Pintasan Keyboard & Tips */}
      {!normalizedQuery && (
        <section id="guide-shortcuts" className="space-y-3 scroll-mt-4">
          <SectionHeading
            title="Pintasan Keyboard & Tips Stabilitas"
            description="Kendali cepat di desktop dan saran agar siaran tetap lancar di ponsel."
          />

          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
            {SHORTCUTS.map((s) => (
              <div
                key={s.keys}
                className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <span className="text-[#D1D5DB]">{s.action}</span>
                <kbd className="rounded-lg border border-white/[0.12] bg-[#1B1F26] px-2.5 py-1 font-mono text-[11px] font-medium text-[#F9FAFB] whitespace-nowrap shrink-0">
                  {s.keys}
                </kbd>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#131518] p-4 space-y-2 text-xs text-[#C7CCD6] leading-relaxed">
            <p className="font-semibold text-[#F9FAFB]">Tips siaran stabil di ponsel &amp; desktop</p>
            <ul className="space-y-1.5 pl-4 list-disc marker:text-[#6F7682]">
              <li>
                Pasang ShawtLive sebagai <strong className="text-[#F3F4F6] font-medium">PWA</strong>{' '}
                agar lebih hemat ruang layar dan seluruh aset siap dipakai offline.
              </li>
              <li>
                Aktifkan opsi <strong className="text-[#F3F4F6] font-medium">Jaga layar tetap menyala</strong>{' '}
                di Lainnya → Umum dan hindari mode hemat baterai agresif untuk browser saat sedang Live.
              </li>
              <li>
                Hindari membuka ShawtLive di dua tab sekaligus saat mengudara agar perangkat mikrofon dan koneksi server tidak saling berebut.
              </li>
              <li>
                Simpan cadangan konfigurasi secara berkala di Lainnya → Umum (aktifkan enkripsi AES-256 jika menyertakan kata sandi).
              </li>
            </ul>
          </div>
        </section>
      )}

      {/* Bagian 4: Tanya Jawab Singkat (FAQ) */}
      {filteredFaqs.length > 0 && (
        <section id="guide-faq" className="space-y-3 scroll-mt-4">
          <SectionHeading
            title="Pemecahan Masalah & Tanya Jawab"
            description="Solusi cepat untuk kendala yang paling sering ditemui."
          />

          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
            {filteredFaqs.map((faq, idx) => {
              const isOpen = Boolean(normalizedQuery) || openFaqIdx === idx;
              const panelId = `guide-faq-${idx}`;
              return (
                <div key={faq.question}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenFaqIdx(openFaqIdx === idx ? null : idx)}
                    className="flex w-full min-h-[50px] items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E5483F]"
                  >
                    <span className="text-xs sm:text-[13px] font-medium text-[#F3F4F6] leading-snug">
                      {faq.question}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#8B92A0] transition-transform duration-150 ${
                        isOpen ? 'rotate-180 text-[#F3F4F6]' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div
                      id={panelId}
                      className="border-t border-white/[0.05] bg-[#101216] px-4 py-3 text-xs text-[#C7CCD6] leading-relaxed"
                    >
                      {faq.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
