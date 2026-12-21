import { useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  ExternalLink,
  GitBranch,
  Globe,
  Heart,
  Scale,
  Send,
} from 'lucide-react';
import {
  APP_DESCRIPTION,
  APP_LINKS,
  APP_NAME,
  APP_RELEASE_DATE,
  APP_VERSION,
} from '../data/appInfo';
import {
  LiveDeckScreenshot,
  LiveDspScreenshot,
  RecordingScreenshot,
  RelayScreenshot,
} from './LandingScreenshots';

type ShowcaseView = 'console' | 'mobile' | 'dsp' | 'relay' | 'record';

function scrollToSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

export function LandingPage({ onOpenApp }: { onOpenApp: () => void }) {
  const [showcase, setShowcase] = useState<ShowcaseView>('console');

  const showcaseTabs: Array<{ id: ShowcaseView; label: string }> = [
    { id: 'console', label: 'Konsol Siaran' },
    { id: 'mobile', label: 'Tampilan Ponsel' },
    { id: 'dsp', label: 'DSP & EQ 10 Pita' },
    { id: 'relay', label: 'Koneksi & Relay' },
    { id: 'record', label: 'Rekam Lokal' },
  ];

  const capabilities = [
    {
      num: '01.',
      title: 'Multi-Protokol Siaran Langsung',
      span: 'lg:col-span-7',
      body: 'Terhubung ke Icecast, SHOUTcast v1/v2, Radio.co, dan WebRTC WHIP (termasuk server TURN opsional). Kelola banyak profil server lengkap dengan sambung ulang otomatis, deteksi perpindahan jaringan (Wi-Fi ↔ Seluler), jadwal mulai otomatis, timer berhenti hitung mundur, pengiriman judul siaran dengan jalur cadangan, dan pemantauan jumlah pendengar langsung lewat server maupun Worker.',
      meta: 'Icecast · SHOUTcast v1/v2 · Radio.co · WebRTC WHIP',
    },
    {
      num: '02.',
      title: 'Jalur Relay Ganda',
      span: 'lg:col-span-5',
      body: 'Siarkan melalui Jalur 1 utama dengan dukungan perpindahan otomatis antar Worker atau relay server, serta Jalur 2 pribadi gratis di Cloudflare lengkap dengan panduan pemasangan langsung dari browser.',
      meta: 'Jalur Utama · Failover Otomatis · Worker Pribadi',
    },
    {
      num: '03.',
      title: 'Studio Audio, Cek Mic & DSP Real-Time',
      span: 'lg:col-span-5',
      body: 'Input ganda dengan Web Deck antrean audio dan kirim judul otomatis, Cek Mic 5 detik dengan target volume LUFS (est.) & rekomendasi gain, Talkover/Auto-Ducking, Push-to-Talk, 6 pad soundboard, EQ 10 pita dengan preset kustom, peredam dengung 50/60 Hz (De-Hum), high-pass, noise gate, kompresor, dan limiter.',
      meta: 'Web Audio API · LUFS Meter · EQ 10 Pita',
    },
    {
      num: '04.',
      title: 'Rekaman Lokal, Riwayat Log & Offline PWA',
      span: 'lg:col-span-7',
      body: 'Rekam dalam format WAV, MP3 (Web Worker), atau WebM Opus dengan simpan bertahap dan pemulihan draf otomatis saat tab tertutup. Simpan riwayat log sesi siaran (durasi, judul siaran, puncak pendengar, reconnect) dan ekspor ke CSV/TXT. Aplikasi bisa dipasang sebagai PWA dan dibuka penuh saat offline, lengkap dengan dukungan kontroler MIDI dan pintasan keyboard.',
      meta: 'IndexedDB · CSV / TXT · WAV / MP3 / WebM · PWA',
    },
  ];

  const steps = [
    {
      num: '01.',
      title: 'Tambah server radio',
      desc: 'Masukkan detail Icecast, SHOUTcast, Radio.co, atau endpoint WebRTC WHIP Anda. Simpan banyak profil sekaligus dan uji koneksi langsung.',
    },
    {
      num: '02.',
      title: 'Uji mic & atur DSP',
      desc: 'Lakukan Cek Mic 5 detik dengan meteran LUFS untuk menyesuaikan gain secara otomatis, lalu aktifkan preset EQ 10 pita, De-Hum, kompresor, atau limiter.',
    },
    {
      num: '03.',
      title: 'Mulai siaran & pantau riwayat',
      desc: 'Tekan Mulai Siaran atau atur timer & jadwal mulai otomatis. Pantau durasi, latensi, jaringan, dan pendengar, lalu ekspor riwayat sesi ke CSV atau TXT.',
    },
  ];

  const specs = [
    { label: 'Protokol Siaran', value: 'Icecast (PUT/SOURCE), SHOUTcast v1/v2, Radio.co, WebRTC WHIP' },
    { label: 'Codec Encoding', value: 'MP3 (Client Web Worker), Opus (WHIP), serta OGG/AAC/FLAC pada server relay FFmpeg' },
    { label: 'Format Rekaman Lokal', value: 'WAV PCM, MP3, WebM Opus dengan pemisah file otomatis & pemulihan draf' },
    { label: 'Pengolahan DSP', value: 'EQ 10 pita (31 Hz–16 kHz) + preset kustom, De-Hum 50/60 Hz, High-Pass, Noise Gate, Kompresor, Limiter, LUFS Meter & Cek Mic' },
    { label: 'Kontrol & Otomasi', value: 'Timer berhenti & jadwal mulai otomatis, deteksi pindah Wi-Fi ↔ Seluler, Web Deck, Talkover, Push-to-Talk, 6 pad soundboard, MIDI' },
    { label: 'Riwayat & Keamanan', value: 'Riwayat log siaran lokal (ekspor CSV/TXT), IndexedDB, ekspor/impor JSON & .buttrc terenkripsi, validasi alamat relay' },
    { label: 'Lisensi & Versi', value: `GNU GPLv3 · v${APP_VERSION} (${APP_RELEASE_DATE})` },
    { label: 'Pengembang', value: APP_LINKS.developer.name },
  ];

  return (
    <div id="top" className="min-h-dvh bg-[#0B0C0E] text-[#F3F4F6] flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0B0C0E]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => scrollToSection('top')}
            className="font-display text-lg font-bold tracking-tight text-[#F9FAFB] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E5483F] rounded"
          >
            {APP_NAME}
          </button>

          <nav
            aria-label="Navigasi landing page"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#9CA3AF]"
          >
            <a
              href="#pratinjau"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('pratinjau');
              }}
              className="hover:text-[#F9FAFB] transition-colors whitespace-nowrap shrink-0"
            >
              Pratinjau
            </a>
            <a
              href="#fitur"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('fitur');
              }}
              className="hover:text-[#F9FAFB] transition-colors whitespace-nowrap shrink-0"
            >
              Fitur
            </a>
            <a
              href="#alur"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('alur');
              }}
              className="hover:text-[#F9FAFB] transition-colors whitespace-nowrap shrink-0"
            >
              Alur Kerja
            </a>
            <a
              href="#spesifikasi"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('spesifikasi');
              }}
              className="hover:text-[#F9FAFB] transition-colors whitespace-nowrap shrink-0"
            >
              Spesifikasi
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onOpenApp();
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
            >
              <span>Buka Studio</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="mx-auto max-w-7xl px-4 sm:px-6 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <p className="font-mono-num text-xs text-[#9CA3AF]">
                {APP_NAME} v{APP_VERSION} · GNU GPLv3 · Berjalan di Browser &amp; PWA
              </p>

              <h1 className="font-display text-[clamp(2.25rem,4.4vw,3.75rem)] font-bold leading-[1.08] tracking-tight text-[#F9FAFB] text-balance">
                Studio siaran radio langsung dari browser dan ponsel.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-[#A1A7B3]">
                {APP_DESCRIPTION} Tanpa instalasi rumit, siap untuk siaran komunitas, podcast langsung, hingga siaran lapangan.
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenApp();
                  }}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#E5483F] px-6 text-sm font-semibold text-white hover:bg-[#d13b33] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
                >
                  <span>Mulai Siaran di Studio</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>

                <a
                  href="#pratinjau"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection('pratinjau');
                  }}
                  className="inline-flex min-h-[48px] items-center text-sm font-medium text-[#D1D5DB] hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap shrink-0"
                >
                  Lihat pratinjau antarmuka
                </a>
              </div>

              <div className="border-t border-white/[0.08] pt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#8B92A0]">
                <span>Gratis &amp; sumber terbuka</span>
                <span aria-hidden="true">·</span>
                <span>Pengaturan tersimpan lokal di perangkat</span>
                <span aria-hidden="true">·</span>
                <span>Siap dibuka offline</span>
              </div>
            </div>

            {/* Hero Code-Faithful Live App Screenshot */}
            <div className="lg:col-span-6">
              <LiveDeckScreenshot compact />
            </div>
          </div>
        </section>

        {/* Interactive App Screenshots Gallery */}
        <section
          id="pratinjau"
          className="scroll-mt-20 border-y border-white/[0.07] bg-[#0E1013]"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 min-w-0">
              <div className="space-y-2 max-w-2xl">
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F9FAFB] text-balance">
                  Tangkapan antarmuka langsung dari aplikasi
                </h2>
                <p className="text-sm sm:text-base text-[#9CA3AF] leading-relaxed">
                  Seluruh tampilan di bawah dirender langsung dari komponen asli ShawtLive. Anda dapat mencoba tombol, penggeser gain, preset EQ, hingga pilihan jalur relay secara langsung.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Pilih tampilan antarmuka ShawtLive"
                className="flex w-full max-w-full lg:w-auto flex-nowrap items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-xl border border-white/[0.08] bg-[#131518] p-1"
              >
                {showcaseTabs.map((tab) => {
                  const active = showcase === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setShowcase(tab.id)}
                      className={`min-h-[36px] rounded-lg px-3.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#E5483F] ${
                        active
                          ? 'bg-[#22262E] text-[#F9FAFB]'
                          : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2">
              {showcase === 'console' && (
                <div className="mx-auto max-w-3xl">
                  <LiveDeckScreenshot />
                </div>
              )}
              {showcase === 'mobile' && (
                <div className="flex flex-col items-center gap-4">
                  <LiveDeckScreenshot showMobileNav />
                  <p className="text-xs text-[#8B92A0]">
                    Tata letak mobile-first dengan navigasi bawah lima menu agar mudah dioperasikan satu tangan.
                  </p>
                </div>
              )}
              {showcase === 'dsp' && <LiveDspScreenshot />}
              {showcase === 'relay' && <RelayScreenshot />}
              {showcase === 'record' && <RecordingScreenshot />}
            </div>
          </div>
        </section>

        {/* Core Capabilities Asymmetric Bento */}
        <section id="fitur" className="scroll-mt-20 mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24 space-y-10">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F9FAFB] text-balance">
              Dirancang untuk kebutuhan siaran nyata
            </h2>
            <p className="text-sm sm:text-base text-[#9CA3AF] leading-relaxed">
              Dari kontrol mikrofon harian hingga pemulihan rekaman otomatis dan pengiriman jalur ganda.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {capabilities.map((cap) => (
              <article
                key={cap.num}
                className={`${cap.span} flex flex-col justify-between gap-6 rounded-2xl border border-white/[0.08] bg-[#131518] p-6 sm:p-7`}
              >
                <div className="space-y-3">
                  <h3 className="font-display text-xl font-semibold tracking-tight text-[#F9FAFB]">
                    <span className="font-mono-num text-[#E5483F] mr-2">{cap.num}</span>
                    {cap.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#A1A7B3] max-w-prose">
                    {cap.body}
                  </p>
                </div>
                <p className="border-t border-white/[0.07] pt-4 text-xs text-[#8B92A0]">
                  {cap.meta}
                </p>
              </article>
            ))}
          </div>
        </section>

        {/* How It Works */}
        <section id="alur" className="scroll-mt-20 border-t border-white/[0.07]">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24 space-y-10">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-2 max-w-xl">
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F9FAFB] text-balance">
                  Mulai mengudara dalam tiga langkah
                </h2>
                <p className="text-sm sm:text-base text-[#9CA3AF]">
                  Seluruh konfigurasi tersimpan rapi di penyimpanan lokal perangkat Anda.
                </p>
              </div>
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenApp();
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 text-sm font-semibold text-[#E5483F] hover:text-[#f0645c] transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <span>Buka aplikasi sekarang</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>

            <ol className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.08] border-y border-white/[0.08]">
              {steps.map((step) => (
                <li key={step.num} className="py-7 md:px-7 first:md:pl-0 last:md:pr-0 space-y-2.5">
                  <span className="font-mono-num text-sm font-semibold text-[#E5483F]">
                    {step.num}
                  </span>
                  <h3 className="font-display text-lg font-semibold text-[#F9FAFB]">
                    {step.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#9CA3AF]">{step.desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Technical Specs Table */}
        <section id="spesifikasi" className="scroll-mt-20 border-t border-white/[0.07] bg-[#0E1013]">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24 space-y-8">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F9FAFB]">
                Ringkasan teknis
              </h2>
              <p className="text-sm sm:text-base text-[#9CA3AF]">
                Seluruh spesifikasi di bawah sesuai dengan fitur yang berjalan pada {APP_NAME} v{APP_VERSION}.
              </p>
            </div>

            <dl className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
              {specs.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-6 py-4"
                >
                  <dt className="sm:col-span-4 text-sm font-medium text-[#D1D5DB]">
                    {row.label}
                  </dt>
                  <dd className="sm:col-span-8 text-sm text-[#9CA3AF] leading-relaxed font-mono-num">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24">
          <div className="rounded-2xl border border-white/[0.08] bg-[#131518] px-6 py-12 sm:px-10 sm:py-14 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="space-y-2 max-w-xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#F9FAFB] text-balance">
                Siap mencoba {APP_NAME} untuk siaran Anda?
              </h2>
              <p className="text-sm sm:text-base text-[#9CA3AF] leading-relaxed">
                Buka langsung di browser tanpa pendaftaran akun. Tambahkan server radio, aktifkan mikrofon, dan mulai siaran.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenApp();
                }}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#E5483F] px-6 text-sm font-semibold text-white hover:bg-[#d13b33] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
              >
                <span>Buka Studio</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <a
                href={APP_LINKS.github.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-white/[0.12] bg-[#1A1D22] px-5 text-sm font-medium text-[#E5E7EB] hover:bg-[#23272F] transition-colors whitespace-nowrap shrink-0"
              >
                <GitBranch className="h-4 w-4" aria-hidden="true" />
                <span>Lihat Kode Sumber</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-white/[0.07] bg-[#0B0C0E]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-10 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-1">
              <span className="font-display text-base font-bold text-[#F9FAFB]">{APP_NAME}</span>
              <p className="text-xs text-[#8B92A0]">
                v{APP_VERSION} · {APP_RELEASE_DATE} · Lisensi {APP_LINKS.license.name}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#9CA3AF]">
              <a
                href={APP_LINKS.developer.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-[#F3F4F6] transition-colors whitespace-nowrap"
              >
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{APP_LINKS.developer.name}</span>
              </a>
              <a
                href={APP_LINKS.license.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-[#F3F4F6] transition-colors whitespace-nowrap"
              >
                <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{APP_LINKS.license.name}</span>
              </a>
              <a
                href={APP_LINKS.github.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-[#F3F4F6] transition-colors whitespace-nowrap"
              >
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                <span>GitHub</span>
              </a>
              <a
                href={APP_LINKS.telegram.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-[#F3F4F6] transition-colors whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Telegram</span>
              </a>
              <a
                href={APP_LINKS.donation.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#F3F4F6] hover:text-[#FCA5A5] transition-colors whitespace-nowrap"
              >
                <Heart className="h-3.5 w-3.5 text-[#E5483F]" aria-hidden="true" />
                <span>Donasi</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-5 text-[11px] text-[#6F7682]">
            <span>
              Dikembangkan secara independen oleh {APP_LINKS.developer.name}.
            </span>
            <button
              type="button"
              onClick={() => scrollToSection('top')}
              className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors whitespace-nowrap"
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Kembali ke atas</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;
